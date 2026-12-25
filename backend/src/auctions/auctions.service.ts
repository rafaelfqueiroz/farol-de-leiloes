import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ConfigService } from '@nestjs/config';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Cache } from 'cache-manager';
import { Model, type Types } from 'mongoose';
import { AuctionEntity, AuctionDocument } from './schemas/auction.schema.js';
import { Auction, AuctionRecord } from './interfaces/auction.interface.js';
import { toAuction } from './auction.mapper.js';
import { activeAuctionFilter } from './utils/auction-filters.js';
import { buildSearch, filterStages, type QueryFilters } from './utils/auction-search.js';
import schedulerConfig, {
  DEFAULT_SEARCH_MAX_TIME_MS,
  SchedulerConfig,
} from '../config/scheduler.config.js';
import { DomainError } from '../common/errors/domain-error.js';
import { serverOperators, stringOf, stringsOf } from '../common/mongo/query-safety.js';
import { caixaTextForms } from '../common/text/caixa-text.js';
import { UF_PATTERN } from './domain/search.js';
import { Clock } from '../common/clock/clock.js';
import { type PageRequest, type Paginated, paginated } from '../common/pagination/paginated.js';

export type { QueryFilters };

const OPTIONS_CACHE_PREFIX = 'options';

/** pt-BR order for a list a person reads (accents and case do not split a letter). */
const byPortuguese = (a: string, b: string) => a.localeCompare(b, 'pt-BR');

/** AR-35: the most property codes one query of `findCodesGoneSinceByJob` asks for. */
const GONE_READ_CHUNK = 500;

@Injectable()
export class AuctionsService {
  private readonly logger = new Logger(AuctionsService.name);
  private readonly cacheEnabled: boolean;
  private readonly maxTimeMs: number;
  private cacheGeneration = 0;
  /** The keys this process wrote under the current generation, to delete them on invalidation. */
  private readonly cachedKeys = new Set<string>();
  /** The options aggregations running now, by key: identical requests share one (AR-35). */
  private readonly inFlight = new Map<string, Promise<OptionRow[]>>();

  constructor(
    @InjectModel(AuctionEntity.name) private readonly auctionRepository: Model<AuctionDocument>,
    @Inject(CACHE_MANAGER) private readonly cacheManager: Cache,
    private readonly configService: ConfigService,
    private readonly clock: Clock, // AR-24
  ) {
    const config = this.configService.get<SchedulerConfig>(schedulerConfig.KEY);
    this.cacheEnabled = config?.cache.neighborhoodsEnabled ?? false;
    this.maxTimeMs = config?.search?.maxTimeMs ?? DEFAULT_SEARCH_MAX_TIME_MS;
  }

  /**
   * SPEC-005 BR-005-06..15, AR-35: one page of the active properties that match every filter, in
   * the order asked (`date_asc` by default), with the total. The current price, the discount and
   * the current round's date are computed in the database at the clock's now (utils/auction-search.ts).
   */
  async query(filters: QueryFilters, page: PageRequest): Promise<Paginated<Auction>> {
    const now = this.clock.now(); // AR-24: one instant for the filter, the sort and the mapping
    // SC-10: aggregation stages are not sanitized by Mongoose, so the builder checks every value
    // to be a string or a finite Decimal before it reaches a stage.
    const { results, count } = buildSearch(filters, page, now);

    this.logger.debug(`Search: ${Object.keys(filters).join(',')}`); // names only (SC-15)

    const options = { maxTimeMS: this.maxTimeMs };
    const { total, items } = await this.withinTime(async () => {
      const [ids, counted] = await Promise.all([
        this.auctionRepository.aggregate<{ _id: Types.ObjectId }>(results, options).exec(),
        this.auctionRepository.aggregate<{ total: number }>(count, options).exec(),
      ]);
      // The page was sorted as ids; its documents come by id and go back in that order. The ids are
      // the database's own, so the operator is server-built (SC-10).
      const docs = ids.length
        ? await this.auctionRepository
            .find({ _id: serverOperators({ $in: ids.map((row) => row._id) }) })
            .maxTimeMS(this.maxTimeMs)
            .lean()
            .exec()
        : [];
      const byId = new Map(docs.map((doc) => [String(doc._id), doc]));
      const ordered = ids.flatMap((row) => byId.get(String(row._id)) ?? []);
      return { total: counted[0]?.total ?? 0, items: ordered };
    });

    this.logger.debug(`[query] page of ${items.length}, total: ${total}`);
    return paginated(
      items.map((doc) => toAuction(doc as AuctionRecord, now)),
      total,
      page,
    );
  }

  /**
   * AR-35: a query that passes its time limit (MongoDB's MaxTimeMSExpired) is `SEARCH_BUSY`, a
   * catalogued 503 the client may retry, logged as a warning: never an unhandled fault. No request
   * value reaches the log line.
   */
  private async withinTime<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (isTimeLimit(error)) {
        this.logger.warn('A search query passed its time limit (SEARCH_MAX_TIME_MS)');
        throw new DomainError('SEARCH_BUSY');
      }
      throw error;
    }
  }

  async findByCode(code: string): Promise<Auction | null> {
    // SC-10: a code is a string; an object (`{ $ne: null }`) is not an auction, it is not found.
    if (typeof code !== 'string') return null;
    // BR-004-17: a property that left the list or is past its dates is still reachable by its
    // number, with its last known data; `available` and `active` say what it is now.
    const doc = await this.auctionRepository.findOne({ code: { $eq: code } }).exec();
    return doc ? toAuction(doc, this.clock.now()) : null; // AR-24
  }

  /**
   * The auctions among `codes` (BR-004-17: unavailable and inactive ones too), in no particular
   * order, mapped at `now` (default: the clock's, AR-24) so a caller that also asked which are
   * active reads both at one instant. Bounded in time like the search (AR-35, SC-04).
   */
  async findByCodes(codes: string[], now: Date = this.clock.now()): Promise<Auction[]> {
    if (!codes.length) return [];
    const docs = await this.withinTime(() =>
      this.auctionRepository
        .find({ code: serverOperators({ $in: codes }) })
        .maxTimeMS(this.maxTimeMs)
        .lean()
        .exec(),
    );
    return docs.map((doc) => toAuction(doc, now));
  }

  /**
   * The codes among `codes` whose auction is active (BR-004-16) at `now` (default: the clock's,
   * AR-24): the same predicate search uses (`activeAuctionFilter`), asked of the database, so a
   * caller can count and page a large set before loading whole auctions. Bounded in time like the
   * search (AR-35, SC-04).
   */
  async findActiveCodes(codes: string[], now: Date = this.clock.now()): Promise<Set<string>> {
    if (!codes.length) return new Set();
    const docs = await this.withinTime(() =>
      this.auctionRepository
        .find({ code: serverOperators({ $in: codes }), ...activeAuctionFilter(now) })
        .select('code')
        .maxTimeMS(this.maxTimeMs)
        .lean()
        .exec(),
    );
    return new Set(docs.map((doc) => doc.code));
  }

  /**
   * SPEC-008 BR-008-15, DL-008-05: the codes of every ACTIVE property (BR-004-16) matching
   * `filters` at the clock's now (AR-24), for the baseline of a saved filter's alerts. It is the
   * search's own filter (`filterStages`, so the same set the search returns, never a second
   * implementation), projecting the code only: no sort, no page, no whole document. Bounded in time
   * like the search (AR-35: SEARCH_BUSY when it runs out). The filters must have been validated
   * through the search's query DTO (AR-34; a saved filter goes through `toSearchQuery`), because
   * aggregation stages are not sanitized by Mongoose (SC-10). The codes are not logged (SC-15).
   */
  async findMatchingCodes(filters: QueryFilters): Promise<string[]> {
    const stages = [
      ...filterStages(filters, this.clock.now(), false),
      { $project: { _id: 0, code: 1 } },
    ];
    const rows = await this.withinTime(() =>
      this.auctionRepository
        .aggregate<{ code?: unknown }>(stages, { maxTimeMS: this.maxTimeMs })
        .exec(),
    );
    return rows.flatMap((row) => (typeof row.code === 'string' ? [row.code] : []));
  }

  /**
   * SPEC-008 BR-008-17: JOB ONLY. The numbers among `codes` of the properties that are unavailable
   * and that no applied list has had since `instant`: what the digest forgets. A property with no
   * record of when it was listed is never one. Read in chunks of GONE_READ_CHUNK codes, a code
   * listed twice once, each bounded in time like the search (AR-35, SC-04).
   */
  async findCodesGoneSinceByJob(instant: Date, codes: readonly string[]): Promise<string[]> {
    const unique = [...new Set(codes)];
    const found: string[] = [];
    for (let start = 0; start < unique.length; start += GONE_READ_CHUNK) {
      const chunk = unique.slice(start, start + GONE_READ_CHUNK);
      const rows = await this.withinTime(() =>
        this.auctionRepository
          .find({
            code: serverOperators({ $in: chunk }),
            available: false,
            listSeenAt: serverOperators({ $lt: instant }),
          })
          .select({ code: 1, _id: 0 })
          .maxTimeMS(this.maxTimeMs)
          .lean()
          .exec(),
      );
      found.push(...rows.map((row) => row.code));
    }
    return found;
  }

  async findDocumentByCode(code: string): Promise<AuctionDocument | null> {
    // SC-10: as findByCode, a non-string code finds nothing.
    if (typeof code !== 'string') return null;
    return this.auctionRepository.findOne({ code: { $eq: code } }).exec();
  }

  /**
   * AR-09: what a reminder needs of a property: its id (the reference a reminder populates) and the
   * property as it is at the read's "now" (rounds, available, active). By property number only: the
   * previous release's requests by document id are gone (SPEC-007 AR-28 contract). Null when there
   * is none.
   */
  async findForReminder(code: string): Promise<{ id: Types.ObjectId; auction: Auction } | null> {
    const doc = await this.findDocumentByCode(code);
    return doc ? { id: doc._id, auction: toAuction(doc, this.clock.now()) } : null; // AR-24
  }

  /**
   * Get all auction codes for sitemap generation
   * Returns codes of active auctions sorted by updatedAt
   */
  async getAllCodes(): Promise<{ code: string; updatedAt: Date }[]> {
    const docs = await this.auctionRepository
      .find(activeAuctionFilter(this.clock.now()))
      .select('code updatedAt')
      .sort({ updatedAt: -1 })
      .lean()
      .exec();

    return docs.map((doc) => ({
      code: doc.code,
      updatedAt: doc.updatedAt,
    }));
  }

  /**
   * The `Auction` of a stored record — for modules that hold one populated into their own
   * documents (favorites), so they map it the same way without the auction schema (AR-09).
   */
  toAuction(record: AuctionRecord): Auction {
    return toAuction(record, this.clock.now()); // AR-24
  }

  /**
   * BR-005-09: the distinct neighborhoods of the ACTIVE properties of a state in any of the cities
   * (as typed or in Caixa's form), sorted pt-BR.
   */
  async getNeighborhoods(state: string, cities: string[]): Promise<string[]> {
    const scope = stateScope(state);
    const wanted = stringsOf(cities, 'city');
    return distinct(await this.optionRows(scope), wanted, (row) => row.neighborhood);
  }

  /** BR-005-09: the distinct cities of the active properties of a state, sorted pt-BR. */
  async getCities(state: string): Promise<string[]> {
    const rows = await this.optionRows(stateScope(state));
    return distinct(rows, undefined, (row) => row.city);
  }

  /**
   * BR-005-09: the distinct property types of the active properties, optionally of a state and of
   * any of some cities; a property whose type is unknown is not an option (BR-005-11).
   */
  async getPropertyTypes(state?: string, cities?: string[]): Promise<string[]> {
    const scope = state === undefined ? ALL_STATES : stateScope(state);
    const wanted = cities === undefined ? undefined : stringsOf(cities, 'city');
    return distinct(await this.optionRows(scope), wanted, (row) => row.propertyType);
  }

  /**
   * What the options lists are made of: one row per city, neighborhood and property type of the
   * ACTIVE properties of a state (or of all of them), BR-005-06. Cached ONE ENTRY PER STATE
   * (AR-35): what a visitor sends (a city, a list of cities) never becomes a key, so the key space
   * is the 27 states, one for all of them, and the lists are cut from the rows in memory. Entries
   * live for the TTL, and `invalidateNeighborhoodsCache` drops them all (#54).
   */
  private async optionRows(scope: string): Promise<OptionRow[]> {
    const generation = this.cacheGeneration;
    const key = `${OPTIONS_CACHE_PREFIX}:${generation}:${scope}`;
    if (this.cacheEnabled) {
      const cached = await this.cacheManager.get<OptionRow[]>(key);
      if (cached) return cached;
    }

    // One aggregation per key at a time, cache or no cache: identical requests that arrive while
    // it runs wait for its rows instead of each grouping the whole state again (AR-35).
    const running = this.inFlight.get(key);
    if (running) return running;
    const load = this.loadOptionRows(scope)
      .then(async (options) => {
        // A state with nothing active is not worth a key; neither is a list computed under a
        // generation an invalidation has since replaced (it would sit there until its TTL).
        if (this.cacheEnabled && options.length > 0 && this.cacheGeneration === generation) {
          await this.cacheManager.set(key, options);
          this.cachedKeys.add(key);
        }
        return options;
      })
      .finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, load);
    return load;
  }

  private async loadOptionRows(scope: string): Promise<OptionRow[]> {
    // `scope` is a validated UF or the "all" marker; an aggregation is not sanitized, so no request
    // value is ever an operator (SC-10).
    const rows = await this.withinTime(() =>
      this.auctionRepository
        .aggregate<{ _id: { city: string; neighborhood?: unknown; propertyType?: unknown } }>(
          [
            {
              $match: {
                $and: [
                  activeAuctionFilter(this.clock.now()),
                  scope === ALL_STATES ? {} : { 'address.state': scope },
                  { 'address.city': { $type: 'string', $ne: '' } },
                ],
              },
            },
            {
              $group: {
                _id: {
                  city: '$address.city',
                  neighborhood: '$address.neighborhood',
                  propertyType: '$propertyType',
                },
              },
            },
          ],
          { maxTimeMS: this.maxTimeMs },
        )
        .exec(),
    );
    return rows.map(({ _id }) => ({
      city: _id.city,
      neighborhood: textOrNull(_id.neighborhood),
      propertyType: textOrNull(_id.propertyType),
    }));
  }

  /**
   * Drops every cached options list (neighborhoods, cities, property types). Called after the list
   * is applied, so a new day's properties show at once. cache-manager 7 has no `reset()` on its
   * stores (#54: the old call was a silent no-op), so the entries this service wrote are deleted
   * by key (at most one per state) and the generation moves on, so an entry a racing read writes
   * afterwards is never read either.
   */
  async invalidateNeighborhoodsCache(): Promise<void> {
    this.cacheGeneration += 1;
    const keys = [...this.cachedKeys];
    this.cachedKeys.clear();
    await Promise.all(keys.map((key) => this.cacheManager.del(key)));
    this.logger.log(`[invalidateNeighborhoodsCache] Options cache invalidated (${keys.length})`);
  }
}

/** One option: where a property is, and what it is. Unknown is null. */
interface OptionRow {
  city: string;
  neighborhood: string | null;
  propertyType: string | null;
}

const ALL_STATES = '*';

/** SC-10: a UF, upper-cased. Anything else is a refused request, never a cache key. */
function stateScope(state: unknown): string {
  const text = stringOf(state, 'state').toUpperCase();
  if (!UF_PATTERN.test(text)) throw new DomainError('VALIDATION_FAILED', { fields: ['state'] });
  return text;
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/**
 * The distinct non-null values of a column of the rows of the cities asked for (any of them, as
 * typed or in Caixa's form; all rows when `cities` is undefined), sorted pt-BR.
 */
function distinct(
  rows: OptionRow[],
  cities: string[] | undefined,
  column: (row: OptionRow) => string | null,
): string[] {
  const wanted = cities === undefined ? undefined : new Set(caixaTextForms(cities));
  const values = new Set<string>();
  for (const row of rows) {
    const value = column(row);
    if (value !== null && (wanted === undefined || wanted.has(row.city))) values.add(value);
  }
  return [...values].sort(byPortuguese);
}

function isTimeLimit(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { code, codeName } = error as { code?: unknown; codeName?: unknown };
  return code === 50 || codeName === 'MaxTimeMSExpired';
}
