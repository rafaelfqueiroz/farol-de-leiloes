import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { AccessContext } from '../access/access-context.js';
import { fromStoredFilterData, toStoredFilterData } from './saved-filters.mapper.js';
import { SavedFiltersRepository, type SavedFilterRecord } from './saved-filters.repository.js';
import { FilterData, SavedFilter } from './interfaces/saved-filter.interface.js';
import businessConfig from '../config/business.config.js';
import { isDuplicateKey, duplicateKeyPattern } from '../common/mongo/duplicate-key.js';
import {
  lowestFreeSlot,
  type StoredName,
  storedSavedFilterName,
} from './domain/saved-filter-name.js';
import { DomainError } from '../common/errors/domain-error.js';
import { type PageRequest, type Paginated, paginated } from '../common/pagination/paginated.js';

/**
 * The duplicate key is the place (`slot`) another request took first, not a name. AR-15, AR-37: this
 * relies on the driver's `keyPattern`, which the MongoDB server sends with E11000 for a duplicate key;
 * a missing pattern reads as a name conflict (409), never a 500.
 */
function takesPlace(error: unknown): boolean {
  return duplicateKeyPattern(error)?.['slot'] !== undefined;
}

@Injectable()
export class SavedFiltersService {
  constructor(
    // AR-08 / SPEC-002 BR-002-02: the account's own data, through its account-scoped repository.
    private readonly savedFilters: SavedFiltersRepository,
    @Inject(businessConfig.KEY)
    private readonly config: ConfigType<typeof businessConfig>,
  ) {}

  /**
   * AR-35: one page of the account's saved filters, newest first (`_id` breaks createdAt ties), with
   * the most filters one account may keep (SPEC-007 BR-007-11: the page says "4 de 10"). The limit is
   * a setting (SAVED_FILTERS_MAX_PER_USER, AR-43) the client cannot know otherwise; the field is
   * additive (AR-28).
   */
  async findPage(
    ctx: AccessContext,
    page: PageRequest,
  ): Promise<Paginated<SavedFilter> & { limit: number }> {
    const [total, docs] = await Promise.all([
      this.savedFilters.count(ctx),
      this.savedFilters.findPage(ctx, page),
    ]);
    return {
      ...paginated(
        docs.map((doc) => this.toSavedFilter(doc)),
        total,
        page,
      ),
      limit: this.config.savedFilters.maxPerUser,
    };
  }

  /**
   * BR-007-09, BR-007-10, AR-15: saves the filters under a name, never past the limit and never under
   * a name the account already uses, however many requests race.
   *
   * The limit is not a count that is read and then acted on. Each filter holds one of the
   * account's places 1..max (`slot`), and the unique `{ userId, slot }` index lets exactly one
   * filter hold each place: a request takes the lowest free place with its insert, so two requests
   * racing for the last place cannot both win (the loser's insert is refused and, finding every place
   * taken, answers SAVED_FILTER_LIMIT_REACHED). Deleting a filter frees its place with the same
   * delete, so a slot is released exactly once and can never drift from the filters that exist. The
   * counter-collection design of OwnerCounterRepository keys an OWNER (an office or a self-advised
   * investor), not an account's own data (BR-002-02), and would need a counter that can fall out
   * of step with the rows (a crash between the two writes) and a seed from today's counts; here the
   * rows are the count, and migration 0016 gives today's filters their places (the seed).
   * `count >= max` is checked first only to answer the plain case cheaply and to hold an account
   * that is over a limit lowered since (SAVED_FILTERS_MAX_PER_USER, AR-43).
   *
   * A name already taken is refused by the unique indexes (E11000): an exact twin by `{ userId,
   * name }`, a case or spacing twin by `{ userId, nameKey }`; both are SAVED_FILTER_NAME_TAKEN, never
   * a 500.
   */
  async create(ctx: AccessContext, rawName: string, filters: FilterData): Promise<SavedFilter> {
    const { name, nameKey } = this.nameOf(rawName);
    // AR-43: the limit is a setting (SAVED_FILTERS_MAX_PER_USER), not a constant here.
    const { maxPerUser } = this.config.savedFilters;
    const limitReached = () => new DomainError('SAVED_FILTER_LIMIT_REACHED', { limit: maxPerUser });
    if ((await this.savedFilters.count(ctx)) >= maxPerUser) throw limitReached();

    // Each refused attempt means another request took the place first: look again, which fills the
    // places up and ends in the limit. maxPerUser + 1 attempts always suffice.
    for (let attempt = 0; attempt <= maxPerUser; attempt++) {
      const slot = lowestFreeSlot(await this.savedFilters.findHeldSlots(ctx), maxPerUser);
      if (slot === null) throw limitReached();
      try {
        // AR-40: the name is the user's text, so it stays out of every error.
        const saved = await this.savedFilters.create(ctx, {
          name,
          nameKey,
          slot,
          filters: toStoredFilterData(filters),
        });
        // AR-15: the places hold the limit only for filters that hold one in 1..max. A filter with
        // none (written by the previous release) or above a limit lowered since holds no place, so
        // count again after the insert: past the limit, take this one back. Two racers may both
        // back off; that is the safe side.
        if ((await this.savedFilters.count(ctx)) > maxPerUser) {
          await this.savedFilters.deleteById(ctx, saved._id.toString());
          throw limitReached();
        }
        return this.toSavedFilter(saved);
      } catch (error) {
        if (!isDuplicateKey(error)) throw error;
        if (!takesPlace(error)) throw new DomainError('SAVED_FILTER_NAME_TAKEN');
      }
    }
    throw limitReached();
  }

  /**
   * BR-007-11: renames one of the account's filters, under the same rules as a new one. Another
   * account's filter is SAVED_FILTER_NOT_FOUND, as a missing or malformed id (AR-14); a name the
   * account already uses by another filter is SAVED_FILTER_NAME_TAKEN, an E11000 race included.
   */
  async rename(ctx: AccessContext, id: string, rawName: string): Promise<SavedFilter> {
    const { name, nameKey } = this.nameOf(rawName);
    try {
      return this.toSavedFilter(await this.savedFilters.rename(ctx, id, name, nameKey));
    } catch (error) {
      if (isDuplicateKey(error)) throw new DomainError('SAVED_FILTER_NAME_TAKEN');
      throw error;
    }
  }

  /** The name as stored; a name that is not text, or is empty once trimmed, is VALIDATION_FAILED. */
  private nameOf(raw: unknown): StoredName {
    if (typeof raw !== 'string') throw new DomainError('VALIDATION_FAILED', { fields: ['name'] }); // SC-10
    const stored = storedSavedFilterName(raw);
    if (!stored.name) throw new DomainError('VALIDATION_FAILED', { fields: ['name'] });
    return stored;
  }

  /** SAVED_FILTER_NOT_FOUND alike for another account's, a missing and a malformed id (AR-14). */
  async delete(ctx: AccessContext, id: string): Promise<boolean> {
    await this.savedFilters.deleteById(ctx, id);
    return true;
  }

  private toSavedFilter(doc: SavedFilterRecord): SavedFilter {
    return {
      _id: doc._id.toString(),
      name: doc.name,
      filters: fromStoredFilterData(doc.filters),
      createdAt: doc.createdAt,
    };
  }
}
