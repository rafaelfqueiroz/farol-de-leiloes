import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ConfigService } from '@nestjs/config';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Cache } from 'cache-manager';
import { isObjectIdOrHexString, Model } from 'mongoose';
import { AuctionEntity, AuctionDocument } from './schemas/auction.schema.js';
import { Auction, AuctionRecord } from './interfaces/auction.interface.js';
import { toAuction } from './auction.mapper.js';
import { activeAuctionFilter } from './utils/auction-filters.js';
import { buildSearch, type QueryFilters } from './utils/auction-search.js';
import schedulerConfig, { SchedulerConfig } from '../config/scheduler.config.js';
import { DomainError } from '../common/errors/domain-error.js';
import { serverOperators } from '../common/mongo/query-safety.js';
import { caixaTextForms } from '../common/text/caixa-text.js';
import { Clock } from '../common/clock/clock.js';
import { type PageRequest, type Paginated, paginated } from '../common/pagination/paginated.js';

export type { QueryFilters };

const OPTIONS_CACHE_PREFIX = 'options';

/** pt-BR order for a list a person reads (accents and case do not split a letter). */
const byPortuguese = (a: string, b: string) => a.localeCompare(b, 'pt-BR');

@Injectable()
export class AuctionsService {
  private readonly logger = new Logger(AuctionsService.name);
  private readonly cacheEnabled: boolean;
  private cacheGeneration = 0;

  constructor(
    @InjectModel(AuctionEntity.name) private readonly auctionRepository: Model<AuctionDocument>,
    @Inject(CACHE_MANAGER) private readonly cacheManager: Cache,
    private readonly configService: ConfigService,
    private readonly clock: Clock, // AR-24
  ) {
    const config = this.configService.get<SchedulerConfig>(schedulerConfig.KEY);
    this.cacheEnabled = config?.cache.neighborhoodsEnabled ?? false;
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

    const [docs, counted] = await Promise.all([
      this.auctionRepository.aggregate<AuctionRecord>(results).exec(),
      this.auctionRepository.aggregate<{ total: number }>(count).exec(),
    ]);
    const total = counted[0]?.total ?? 0;

    this.logger.log(`[query] Found ${docs.length} docs, total: ${total}`);
    return paginated(
      docs.map((doc) => toAuction(doc, now)),
      total,
      page,
    );
  }

  async findByCode(code: string): Promise<Auction | null> {
    // SC-10: a code is a string; an object (`{ $ne: null }`) is not an auction, it is not found.
    if (typeof code !== 'string') return null;
    // BR-004-17: a property that left the list or is past its dates is still reachable by its
    // number, with its last known data; `available` and `active` say what it is now.
    const doc = await this.auctionRepository.findOne({ code: { $eq: code } }).exec();
    return doc ? toAuction(doc, this.clock.now()) : null; // AR-24
  }

  /** The auctions among `codes` (BR-004-17: unavailable and inactive ones too), in no particular order. */
  async findByCodes(codes: string[]): Promise<Auction[]> {
    if (!codes.length) return [];
    const docs = await this.auctionRepository
      .find({ code: serverOperators({ $in: codes }) })
      .lean()
      .exec();
    return docs.map((doc) => toAuction(doc, this.clock.now())); // AR-24
  }

  /**
   * The codes among `codes` whose auction is active (BR-004-16): the same predicate search uses
   * (`activeAuctionFilter`), asked of the database, so a caller can count and page a large set
   * before loading whole auctions.
   */
  async findActiveCodes(codes: string[]): Promise<Set<string>> {
    if (!codes.length) return new Set();
    const docs = await this.auctionRepository
      .find({ code: serverOperators({ $in: codes }), ...activeAuctionFilter(this.clock.now()) }) // AR-24
      .select('code')
      .lean()
      .exec();
    return new Set(docs.map((doc) => doc.code));
  }

  async findDocumentByCode(code: string): Promise<AuctionDocument | null> {
    // SC-10: as findByCode, a non-string code finds nothing.
    if (typeof code !== 'string') return null;
    return this.auctionRepository.findOne({ code: { $eq: code } }).exec();
  }

  /** AR-09: reminders resolve legacy document ids through the auctions service boundary. */
  async findDocumentById(id: string): Promise<AuctionDocument | null> {
    // SC-10: reject operator objects and malformed ids before querying; database faults propagate.
    if (typeof id !== 'string' || !isObjectIdOrHexString(id)) return null;
    return this.auctionRepository.findOne({ _id: { $eq: id } }).exec();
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
   * (the stored texts, exactly), sorted pt-BR.
   */
  async getNeighborhoods(state: string, cities: string[]): Promise<string[]> {
    const upper = stringOf(state, 'state').toUpperCase();
    const list = stringsOf(cities, 'city');
    return this.options(
      `neighborhoods:${upper}:${[...list].sort().join('|')}`,
      { 'address.state': upper, 'address.city': { $in: caixaTextForms(list) } },
      'address.neighborhood',
    );
  }

  /** BR-005-09: the distinct cities of the active properties of a state, sorted pt-BR. */
  async getCities(state: string): Promise<string[]> {
    const upper = stringOf(state, 'state').toUpperCase();
    return this.options(`cities:${upper}`, { 'address.state': upper }, 'address.city');
  }

  /**
   * BR-005-09: the distinct property types of the active properties, optionally of a state and of
   * any of some cities; a property whose type is unknown is not an option (BR-005-11).
   */
  async getPropertyTypes(state?: string, cities?: string[]): Promise<string[]> {
    const upper = state === undefined ? undefined : stringOf(state, 'state').toUpperCase();
    const list = cities === undefined ? undefined : stringsOf(cities, 'city');
    const match: Record<string, unknown> = {};
    if (upper !== undefined) match['address.state'] = upper;
    if (list !== undefined) match['address.city'] = { $in: caixaTextForms(list) };
    return this.options(
      `propertyTypes:${upper ?? ''}:${[...(list ?? [])].sort().join('|')}`,
      match,
      'propertyType',
    );
  }

  /**
   * The distinct non-empty values of `field` among the active properties that match `match`,
   * pt-BR sorted. Cached when the cache is on (#54: the key carries the generation that
   * `invalidateNeighborhoodsCache` advances, so an invalidation really drops every entry; the
   * entry TTL bounds what a round passing during the day leaves behind).
   */
  private async options(
    key: string,
    match: Record<string, unknown>,
    field: string,
  ): Promise<string[]> {
    const cacheKey = `${OPTIONS_CACHE_PREFIX}:${this.cacheGeneration}:${key}`;
    if (this.cacheEnabled) {
      const cached = await this.cacheManager.get<string[]>(cacheKey);
      if (cached) {
        this.logger.debug(`[options] Cache hit for ${cacheKey}`);
        return cached;
      }
    }

    // BR-005-06: only active properties are an option. `match` is built here from checked texts;
    // an aggregation is not sanitized, so no request value is ever an operator.
    const rows = await this.auctionRepository
      .aggregate<{ _id: string }>([
        {
          $match: {
            $and: [
              activeAuctionFilter(this.clock.now()),
              match,
              { [field]: { $type: 'string', $ne: '' } },
            ],
          },
        },
        { $group: { _id: `$${field}` } },
      ])
      .exec();
    const values = rows.map((row) => row._id).sort(byPortuguese);

    if (this.cacheEnabled) await this.cacheManager.set(cacheKey, values);
    return values;
  }

  /**
   * Drops every cached options list (neighborhoods, cities, property types). Called after the list
   * is applied, so a new day's properties show at once. cache-manager 7 has no `reset()` on its
   * stores (#54: the old call was a silent no-op), so the keys are versioned instead: the old
   * generation is never read again and its entries expire with their TTL.
   */
  invalidateNeighborhoodsCache(): Promise<void> {
    this.cacheGeneration += 1;
    this.logger.log('[invalidateNeighborhoodsCache] Options cache invalidated');
    return Promise.resolve();
  }
}

/** SC-10: a text that came from a request; anything else is a refused request. */
function stringOf(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    throw new DomainError('VALIDATION_FAILED', { fields: [field] });
  }
  return value;
}

function stringsOf(value: unknown, field: string): string[] {
  if (!Array.isArray(value)) throw new DomainError('VALIDATION_FAILED', { fields: [field] });
  return value.map((item) => stringOf(item, field));
}
