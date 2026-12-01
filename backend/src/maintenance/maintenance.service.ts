// SPEC-003 BR-003-03: maintenance windows announced inside the product. The rules are in
// domain/; this orchestrates the Clock (AR-24), the store (AR-08) and a short cache for the public
// banner.
import { Injectable, Logger } from '@nestjs/common';
import { parseISO } from 'date-fns';
import { Clock } from '../common/clock/clock.js';
import { inBrasilia } from '../common/clock/brasilia-time.js';
import { DomainError } from '../common/errors/domain-error.js';
import type { PageRequest, Paginated } from '../common/pagination/paginated.js';
import {
  invalidWindowFields,
  isUpcomingOrInProgress,
  upcomingBounds,
} from './domain/maintenance-window.js';
import type { MaintenanceRecord } from './maintenance-record.js';
import { MaintenanceStore } from './maintenance.store.js';

/** The longest announcement text (a banner line, not an essay). */
export const MAX_MESSAGE_LENGTH = 500;

/** The banner shows at most this many windows at once; a lean, bounded public read. */
export const UPCOMING_LIMIT = 20;

/**
 * How long the public list is reused, by the injected Clock. The banner is requested on page
 * loads by every visitor; the data changes a few times a month. Create and delete drop the
 * cache and the read under way at once, so an admin sees their change immediately.
 */
export const UPCOMING_CACHE_TTL_MS = 30_000;

/**
 * How old, by the injected Clock, a read under way may be for a caller who misses the cache to
 * join it. A read can stay pending far longer than the query may execute (maxTimeMS bounds no
 * wait for a server or a connection, and no lost reply), so an older one is replaced.
 */
export const UPCOMING_JOIN_MAX_AGE_MS = 1_000;

export interface CreateMaintenanceInput {
  /** ISO 8601; without an offset it is read as Brasília time (AR-23). */
  startsAt: string;
  endsAt: string;
  message: string;
}

@Injectable()
export class MaintenanceService {
  private readonly logger = new Logger(MaintenanceService.name);
  /** `read` orders the reads: a replaced one that answers late must not replace a newer one. */
  private cache: { read: number; loadedAt: number; records: MaintenanceRecord[] } | null = null;
  /** The latest read under way: callers who miss the cache while it is young share it. */
  private loading: { startedAt: number; promise: Promise<MaintenanceRecord[]> } | null = null;
  private reads = 0;
  /** Counts the changes made here: what was read before the latest one is stale. */
  private generation = 0;

  constructor(
    private readonly store: MaintenanceStore,
    private readonly clock: Clock, // AR-24
  ) {}

  /**
   * BR-003-03 / DL-003-03: a window announced with less than 48 h notice is accepted (an urgent
   * security patch) but the domain reports it as not announced in time, so it counts as
   * downtime. `announcedAt` is the server's now, never the caller's.
   */
  async create(input: CreateMaintenanceInput, adminId: string): Promise<MaintenanceRecord> {
    const now = this.clock.now();
    const startsAt = parseInstant(input.startsAt);
    const endsAt = parseInstant(input.endsAt);
    const message = input.message.trim();

    const fields = invalidWindowFields({ startsAt, endsAt }, now);
    if (message.length === 0 || message.length > MAX_MESSAGE_LENGTH) fields.push('message');
    if (fields.length > 0) throw new DomainError('VALIDATION_FAILED', { fields });

    const record = await this.store.insert({
      startsAt,
      endsAt,
      message,
      announcedAt: now,
      createdBy: adminId,
    });
    this.invalidate();
    // AR-46 / SC-15: the window id only. The operator is the request's hashed `userHash` in the
    // log context, never a raw account id inside the message; the text is not logged either.
    this.logger.log(`Maintenance window ${record.id} announced`);
    return record;
  }

  /** AR-35: every window, newest start first (admin). */
  findPage(page: PageRequest): Promise<Paginated<MaintenanceRecord>> {
    return this.store.findPage(page);
  }

  /** The windows in progress or starting within 14 days, soonest first (public). */
  async upcoming(): Promise<MaintenanceRecord[]> {
    const now = this.clock.now();
    const cached = this.cache;
    if (
      cached &&
      now.getTime() - cached.loadedAt >= 0 &&
      now.getTime() - cached.loadedAt < UPCOMING_CACHE_TTL_MS
    ) {
      return cached.records.filter((record) => isUpcomingOrInProgress(record, now));
    }
    const age = this.loading ? now.getTime() - this.loading.startedAt : null;
    if (this.loading && age !== null && age >= 0 && age < UPCOMING_JOIN_MAX_AGE_MS) {
      return this.loading.promise;
    }
    return this.read(now);
  }

  /**
   * One read for the concurrent misses: the banner is on every page view, so a slow database must
   * not get a query per visitor. A failed read is not kept.
   */
  private read(now: Date): Promise<MaintenanceRecord[]> {
    const generation = this.generation;
    const read = ++this.reads;
    const promise: Promise<MaintenanceRecord[]> = this.store
      .findUpcoming(upcomingBounds(now), UPCOMING_LIMIT)
      .then((records) => {
        // the windows changed while this was read, or a newer read has answered already: it
        // answers who asked for it, and no one else
        if (generation === this.generation && read > (this.cache?.read ?? 0)) {
          this.cache = { read, loadedAt: now.getTime(), records };
        }
        return records;
      })
      .finally(() => {
        if (this.loading?.promise === promise) this.loading = null;
      });
    this.loading = { startedAt: now.getTime(), promise };
    return promise;
  }

  /** A window was created or removed: nothing read before is cached or joined from now on. */
  private invalidate(): void {
    this.generation += 1;
    this.cache = null;
    this.loading = null;
  }

  /** Only a window that has not started can be removed; once started it is part of the record. */
  async remove(id: string): Promise<void> {
    const deleted = await this.store.deleteNotStarted(id, this.clock.now());
    if (deleted) {
      this.invalidate();
      this.logger.log(`Maintenance window ${id} removed before it started`);
      return;
    }
    if (await this.store.exists(id)) {
      throw new DomainError('MAINTENANCE_WINDOW_ALREADY_STARTED', { id });
    }
    throw new DomainError('MAINTENANCE_WINDOW_NOT_FOUND');
  }
}

/** AR-23: an instant with no offset is Brasília time, never the server's zone. */
function parseInstant(value: string): Date {
  return new Date(parseISO(value, { in: inBrasilia }).getTime());
}
