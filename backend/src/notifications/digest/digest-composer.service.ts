// SPEC-008 BR-008-12, BR-008-16..19, BR-008-24, BR-008-26, BR-008-27, BR-002-29 (#8): reads what ONE
// account follows, asks the rules (notifications/domain/digest.ts) what its digest holds, and writes
// the message. It sends and stores nothing. Every read is given that account's id, so nothing of
// another account can reach its message. The id, the filter names and the codes followed are never
// logged (SC-15).
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuctionsService } from '../../auctions/auctions.service.js';
import { DomainError } from '../../common/errors/domain-error.js';
import type { Env } from '../../config/env.js';
import businessConfig, { type BusinessConfig } from '../../config/business.config.js';
import { FavoritesJobReader } from '../../favorites/favorites-job-reader.service.js';
import { FilterDataResponseDto } from '../../saved-filters/dto/filter-data.dto.js';
import { toMatchingCriteria } from '../../saved-filters/saved-filter-query.js';
import {
  type AlertFilterForJob,
  SavedFiltersJobReader,
} from '../../saved-filters/saved-filters-job-reader.service.js';
import {
  composeDigest,
  type Digest,
  type DigestAlertFilter,
  type DigestEnabled,
  type DigestFilterState,
} from '../domain/digest.js';
import {
  followedCodes,
  nextMemory,
  sameCodes,
  type FilterMemory,
  recordMissed,
} from '../domain/digest-memory.js';
import { missedByFirstRun } from '../domain/digest-policy.js';
import { NotificationEligibilityService } from '../notification-eligibility.service.js';
import { UnsubscribeLinks } from '../unsubscribe-links.js';
import type { DigestRunRecord } from './digest-runs.repository.js';
import type { DigestWindow } from './digest-window.js';
import { type DigestMessage, renderDigest } from './templates/digest.template.js';

/** What the account's row says of the digests before this one. */
export interface AccountMemory {
  /** The end of the last window told or dropped; null: none. */
  cutoffAt: Date | null;
  memoryBehind: boolean;
}

/** What a filter is to remember, and the baseline it was read from. */
export interface FilterMemoryWrite {
  filterId: string;
  baselineAt: Date;
  memory: FilterMemory;
}

export interface Composition {
  /** False when the account may receive neither part of a digest now. */
  eligible: boolean;
  /** Null when there is nothing to send. */
  message: DigestMessage | null;
  memories: FilterMemoryWrite[];
  /** What to remember when the message could not be sent and its window is kept (BR-008-24). */
  memoriesIfNotSent: FilterMemoryWrite[];
}

interface Follows {
  favorites: { code: string; addedAt: Date }[];
  filters: (DigestAlertFilter & { stored: AlertFilterForJob })[];
}

const NOTHING_ON = { savedFilterNewProperties: false, followedPropertyChanges: false };

/**
 * The follows, with each filter whose memory should have been written and was not recorded now
 * (`recordMissed`): one the latest first run missed, or one of a window moved to the present with
 * nothing composed (`memoryBehind`).
 */
function recordedWhereMissed(
  follows: Follows,
  { cutoffAt, memoryBehind }: AccountMemory,
  primedAt: Date | null,
  changes: readonly { propertyCode: string; createdAt: Date }[],
): Follows {
  const unwrittenUpTo = ({ enabledAt }: DigestAlertFilter) => {
    if (memoryBehind && cutoffAt && enabledAt < cutoffAt) return cutoffAt;
    return missedByFirstRun(enabledAt, cutoffAt, primedAt) ? primedAt : null;
  };
  return {
    ...follows,
    filters: follows.filters.map((filter) => {
      const upTo = unwrittenUpTo(filter);
      if (!upTo) return filter;
      const since = changes.filter((entry) => entry.createdAt > upTo);
      return {
        ...filter,
        ...recordMissed(filter, new Set(since.map((entry) => entry.propertyCode))),
      };
    }),
  };
}

@Injectable()
export class DigestComposer {
  private readonly logger = new Logger(DigestComposer.name);

  constructor(
    private readonly favorites: FavoritesJobReader,
    private readonly savedFilters: SavedFiltersJobReader,
    private readonly auctions: AuctionsService,
    private readonly eligibility: NotificationEligibilityService,
    private readonly unsubscribe: UnsubscribeLinks,
    private readonly config: ConfigService<Env, true>,
    @Inject(businessConfig.KEY) private readonly business: BusinessConfig,
  ) {}

  /**
   * AR-12: JOB ONLY. The digest of `accountId` for the run, after `memory.cutoffAt`. For a first
   * run (PRIME) nothing is told: only what to remember.
   */
  async compose(
    accountId: string,
    memory: AccountMemory,
    run: DigestRunRecord,
    window: DigestWindow,
  ): Promise<Composition> {
    const { cutoffAt } = memory;
    const read = await this.followsOf(accountId);
    // BR-008-17: what a filter follows and no longer matches may have left after the run's instant.
    const later = await window.entriesAfter(
      read.filters.flatMap((filter) => {
        const matching = new Set(filter.matching);
        return filter.following.filter((code) => !matching.has(code));
      }),
    );
    if (run.kind === 'PRIME') {
      const digest = this.decide(read, cutoffAt, run, { enabled: NOTHING_ON, changes: later });
      return {
        eligible: false,
        message: null,
        memories: await this.memoriesOf(read, digest.nextFilterStates, window),
        memoriesIfNotSent: [],
      };
    }

    const codes = [
      ...new Set([
        ...read.favorites.map((favorite) => favorite.code),
        ...read.filters.flatMap((filter) => {
          const known = new Set(filter.known);
          return [...filter.following, ...filter.matching.filter((code) => !known.has(code))];
        }),
      ]),
    ];
    const starts = [
      ...read.favorites.map((favorite) => favorite.addedAt),
      ...read.filters.map((filter) => filter.enabledAt),
    ];
    const lower = cutoffAt ?? new Date(Math.min(run.upTo.getTime(), ...starts.map(Number)));
    const changes = [...(await window.entries(codes, lower)), ...later];
    const notBefore = await window.primedUpTo();
    const follows = recordedWhereMissed(read, memory, notBefore, changes);
    const properties = await this.factsOfGone(follows, changes);
    // BR-008-06, BR-008-11: asked last, as close to the send as the composition allows.
    const enabled = await this.enabledFor(accountId);
    // BR-008-24: asked after what is on (NotificationEligibilityService.turnedOnAtByJob).
    const [newOnAt, changesOnAt] = await Promise.all([
      this.eligibility.turnedOnAtByJob(accountId, 'SAVED_FILTER_NEW_PROPERTIES'),
      this.eligibility.turnedOnAtByJob(accountId, 'FOLLOWED_PROPERTY_CHANGE'),
    ]);
    const digest = this.decide(follows, cutoffAt, run, {
      enabled,
      changes,
      properties,
      notBefore,
      turnedOnAt: { savedFilterNewProperties: newOnAt, followedPropertyChanges: changesOnAt },
    });
    return {
      eligible: enabled.savedFilterNewProperties || enabled.followedPropertyChanges,
      message:
        digest.sections.length > 0 ? await this.write(accountId, follows, digest, run) : null,
      memories: await this.memoriesOf(follows, digest.nextFilterStates, window),
      memoriesIfNotSent: await this.memoriesOf(follows, digest.filterStatesIfNotSent, window),
    };
  }

  /** AR-12: JOB ONLY. Whether the account may receive either part of a digest now (BR-008-11). */
  async canReceive(accountId: string): Promise<boolean> {
    const enabled = await this.enabledFor(accountId);
    return enabled.savedFilterNewProperties || enabled.followedPropertyChanges;
  }

  private async enabledFor(accountId: string): Promise<DigestEnabled> {
    const [news, followed] = await Promise.all([
      this.eligibility.checkByJob(accountId, 'SAVED_FILTER_NEW_PROPERTIES'),
      this.eligibility.checkByJob(accountId, 'FOLLOWED_PROPERTY_CHANGE'),
    ]);
    return { savedFilterNewProperties: news.send, followedPropertyChanges: followed.send };
  }

  private async followsOf(accountId: string): Promise<Follows> {
    const [favorites, stored] = await Promise.all([
      this.favorites.findOfAccountByJob(accountId),
      this.savedFilters.findAlertFiltersOfAccountByJob(accountId),
    ]);
    const filters: Follows['filters'] = [];
    // One search at a time: each may take up to the search's time limit.
    for (const filter of stored) {
      const matching = await this.matchingOf(filter);
      if (!matching) continue;
      filters.push({
        filterId: filter.filterId,
        known: filter.knownCodes,
        following: followedCodes(filter.knownCodes, filter.unfollowedCodes),
        matching,
        enabledAt: filter.enabledAt,
        stored: filter,
      });
    }
    return { favorites, filters };
  }

  /**
   * The codes matching the filter now; null for stored criteria the search itself refuses
   * (BR-007-10): that filter is left out, and keeps what it remembers.
   */
  private async matchingOf(filter: AlertFilterForJob): Promise<string[] | null> {
    let criteria;
    try {
      criteria = await toMatchingCriteria(filter.criteria);
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      this.logger.warn('Digest: a saved filter with criteria the search refuses was left out');
      return null;
    }
    return this.auctions.findMatchingCodes(criteria);
  }

  private decide(
    follows: Follows,
    previousDigestAt: Date | null,
    run: DigestRunRecord,
    facts: Partial<Parameters<typeof composeDigest>[0]> & {
      enabled: Parameters<typeof composeDigest>[0]['enabled'];
    },
  ): Digest {
    return composeDigest({
      favorites: follows.favorites,
      filters: follows.filters,
      changes: [],
      properties: new Map(),
      previousDigestAt,
      upTo: run.upTo,
      sectionLimit: this.business.digest.sectionLimit,
      ...facts,
    });
  }

  /** BR-008-17: the rounds of the followed properties that left the list in the window. */
  private async factsOfGone(follows: Follows, changes: { propertyCode: string; type: string }[]) {
    const followed = new Set(follows.filters.flatMap((filter) => filter.following));
    const gone = changes
      .filter((entry) => entry.type === 'BECAME_UNAVAILABLE' && followed.has(entry.propertyCode))
      .map((entry) => entry.propertyCode);
    const found = await this.auctions.findByCodes([...new Set(gone)]);
    return new Map(found.map((property) => [property.code, property]));
  }

  /** Of the filters of `states`, those whose lists change (BR-008-16, BR-008-17). */
  private async memoriesOf(
    follows: Follows,
    states: readonly DigestFilterState[],
    window: DigestWindow,
  ): Promise<FilterMemoryWrite[]> {
    if (states.length === 0) return [];
    const forgotten = await window.forgottenAmong(states.flatMap((state) => state.known));
    const storedBy = new Map(follows.filters.map(({ stored }) => [stored.filterId, stored]));
    return states.flatMap((state): FilterMemoryWrite[] => {
      const stored = storedBy.get(state.filterId);
      if (!stored) return [];
      const memory = nextMemory(state, forgotten);
      const unchanged =
        sameCodes(memory.knownCodes, stored.knownCodes) &&
        sameCodes(memory.unfollowedCodes, stored.unfollowedCodes);
      return unchanged
        ? []
        : [{ filterId: stored.filterId, baselineAt: stored.baselineAt, memory }];
    });
  }

  private async write(
    accountId: string,
    follows: Follows,
    digest: Digest,
    run: DigestRunRecord,
  ): Promise<DigestMessage> {
    // BR-008-12: an optional e-mail goes out only with a link that stops it. The boot refuses the
    // digest without the key (env.schema.ts); should there be none, nothing is sent.
    const unsubscribe = this.unsubscribe.linksFor(accountId, 'digest');
    if (!unsubscribe) throw new Error('No unsubscribe link: UNSUBSCRIBE_SECRET is not set');
    const codes = digest.sections.flatMap((section) => section.items.map((item) => item.code));
    const found = await this.auctions.findByCodes([...new Set(codes)]);
    return renderDigest({
      // A SEND run always has its data date; the run day stands in for a type that allows null.
      dataDate: run.dataDate ?? run.day,
      sections: digest.sections,
      // The criteria as the API answers them, which is what the site's "Ver imóveis" reads.
      filters: new Map(
        follows.filters.map(({ stored }) => [
          stored.filterId,
          { name: stored.name, criteria: new FilterDataResponseDto(stored.criteria) },
        ]),
      ),
      properties: new Map(
        found.map((property) => [
          property.code,
          {
            title: property.title ?? null,
            propertyType: property.propertyType ?? null,
            neighborhood: property.address?.neighborhood ?? null,
            city: property.address?.city ?? null,
            state: property.address?.state ?? null,
          },
        ]),
      ),
      siteUrl: this.config.get('FRONTEND_URL', { infer: true }),
      unsubscribe,
    });
  }
}
