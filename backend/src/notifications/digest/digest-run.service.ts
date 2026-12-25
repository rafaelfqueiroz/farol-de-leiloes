// SPEC-008 BR-008-22..25, BR-008-32, BR-008-33, AR-03, AR-35 (#8): a tick of the digest: which run
// is due or under way (read from the database, so a restart goes on where it was), the day's retries,
// then the accounts with favorites or alerts, a page at a time and one after another, until the tick's
// time is up. A run ends when every account was paged and none is left to retry; a SEND the day ends
// first is ended as INCOMPLETE.
import { Injectable } from '@nestjs/common';
import { ImportRunService } from '../../auctions/import-runs/import-run.service.js';
import { brasiliaToday } from '../../common/clock/brasilia-time.js';
import { Clock } from '../../common/clock/clock.js';
import { FavoritesJobReader } from '../../favorites/favorites-job-reader.service.js';
import { SavedFiltersJobReader } from '../../saved-filters/saved-filters-job-reader.service.js';
import { mergeAccountPages } from '../domain/digest-accounts.js';
import { DIGEST_QUOTA_PAUSE_MINUTES } from '../domain/digest-attempt.js';
import { decideDigestRun } from '../domain/digest-policy.js';
import { type DigestAccountResult, DigestAccountService } from './digest-account.service.js';
import { DigestDeliveriesRepository } from './digest-deliveries.repository.js';
import { type DigestRunRecord, DigestRunsRepository } from './digest-runs.repository.js';
import type { DigestWindow } from './digest-window.js';

/** How long one tick works before leaving the rest to the next one. */
export const DIGEST_TICK_BUDGET_MS = 50_000;
/** Accounts read at a time (AR-35). */
export const DIGEST_ACCOUNT_BATCH = 50;

/** Results that are no account's digest, so they are not counted. */
const UNCOUNTED: readonly DigestAccountResult[] = ['SKIPPED', 'NOT_CLAIMED'];

@Injectable()
export class DigestRunService {
  constructor(
    private readonly runs: DigestRunsRepository,
    private readonly deliveries: DigestDeliveriesRepository,
    private readonly accounts: DigestAccountService,
    private readonly imports: ImportRunService,
    private readonly favorites: FavoritesJobReader,
    private readonly savedFilters: SavedFiltersJobReader,
    private readonly clock: Clock,
  ) {}

  /** The run this tick finished, or null. */
  async advance(): Promise<DigestRunRecord | null> {
    const started = this.clock.now();
    const run = await this.currentRun(started);
    if (!run || (run.resumeAt && run.resumeAt > started)) return null;
    const window = this.accounts.changeWindow(await this.runs.findCoveredUpTo(), run.upTo);
    const mayGoOn = async () => {
      const now = this.clock.now();
      if (now.getTime() - started.getTime() >= DIGEST_TICK_BUDGET_MS) return false;
      // BR-008-23: a day's digest is not sent on another day; the next run holds its events.
      if (run.kind === 'SEND') return brasiliaToday(this.clock) === run.day;
      return !(await this.importOpen());
    };

    const due = await this.deliveries.findDueByJob(run.day, started, DIGEST_ACCOUNT_BATCH);
    for (const accountId of due) {
      if (!(await mayGoOn()) || !(await this.one(accountId, run, window, false))) return null;
    }
    if (!(await this.page(run, window, mayGoOn))) return null;
    if (run.kind === 'PRIME') await this.deliveries.closeRestByJob(run.upTo);
    if (await this.deliveries.hasPendingByJob(run.day)) return null;
    const failed = (await this.runs.find(run.day, run.kind))?.counts['FAILED'] ?? 0;
    return this.runs.finish(run.id, this.clock.now(), failed > 0 ? 'PARTIAL_FAILURE' : 'SUCCESS');
  }

  /**
   * AR-03: ends the SEND runs their day ended before they finished, and answers them to be
   * reported. A first run is not one: it resumes.
   */
  async endIncomplete(): Promise<DigestRunRecord[]> {
    return this.runs.endIncompleteBefore(
      brasiliaToday(this.clock),
      await this.runs.findOffSeenAt(),
      this.clock.now(),
    );
  }

  /**
   * AR-04: notes that this process runs with the switch off, and clears the paging cursor of a run
   * left unfinished. No account data is read.
   */
  markSwitchedOff(): Promise<void> {
    return this.runs.markOff(this.clock.now());
  }

  /** Every account after the run's cursor; false when the tick must stop first. */
  private async page(
    run: DigestRunRecord,
    window: DigestWindow,
    mayGoOn: () => Promise<boolean>,
  ): Promise<boolean> {
    if (run.paged) return true;
    let after = run.lastAccountId;
    for (;;) {
      if (!(await mayGoOn())) return false;
      const request = { after, limit: DIGEST_ACCOUNT_BATCH };
      const page = mergeAccountPages(
        await this.favorites.pageAccountIdsByJob(request),
        await this.savedFilters.pageAccountIdsByJob(request),
        DIGEST_ACCOUNT_BATCH,
      );
      for (const accountId of page.accountIds) {
        if (!(await mayGoOn()) || !(await this.one(accountId, run, window, true))) return false;
      }
      if (page.next === null) break;
      after = page.next;
    }
    await this.runs.markPaged(run.id);
    return true;
  }

  /** One account; false when the sender's daily quota pauses the run. */
  private async one(
    accountId: string,
    run: DigestRunRecord,
    window: DigestWindow,
    paging: boolean,
  ): Promise<boolean> {
    const result = await this.accounts.deliver(accountId, run, window);
    if (result === 'QUOTA') {
      // The cursor stays: this account and the ones after it are taken when the run resumes.
      const resumeAt = new Date(this.clock.now().getTime() + DIGEST_QUOTA_PAUSE_MINUTES * 60_000);
      await this.runs.pause(run.id, resumeAt);
      return false;
    }
    const counted = UNCOUNTED.includes(result) || result === 'RETRY' ? null : result;
    await this.runs.record(run.id, counted, paging ? accountId : undefined);
    return true;
  }

  /**
   * DL-008-05: a first run records what matches, so it works only while no import is writing the
   * catalogue: asked before the run and before each of its accounts.
   */
  private async importOpen(): Promise<boolean> {
    return (await this.imports.findOpen()).length > 0;
  }

  /** The run under way, or the one that is now due (domain/digest-policy.ts). */
  private async currentRun(now: Date): Promise<DigestRunRecord | null> {
    const today = brasiliaToday(this.clock);
    const todaysSend = await this.runs.find(today, 'SEND');
    const prime = await this.runs.findLatestPrime();
    const offSeenAt = await this.runs.findOffSeenAt();
    const latest = await this.imports.lastCompletedUpdate();
    const decision = decideDigestRun({
      now,
      primeStartedAt: prime?.upTo ?? null,
      primeOpen: prime !== null && !prime.finishedAt,
      offSeenAt,
      coveredUpTo: await this.runs.findCoveredUpTo(),
      latestUpdateAt: latest?.completedAt ?? null,
      sendOpenedToday: todaysSend !== null,
    });
    // Today's SEND goes on until it ends, unless the digest is to start fresh.
    if (decision === 'NONE') return todaysSend && !todaysSend.finishedAt ? todaysSend : null;
    if (decision === 'SEND') {
      // decideDigestRun answers SEND only with a completed update.
      if (!latest) return null;
      return this.runs.open({
        day: today,
        kind: 'SEND',
        upTo: latest.completedAt,
        importRunId: latest.importRunId,
        dataDate: latest.brasiliaDate,
        startedAt: now,
      });
    }
    if (await this.importOpen()) return null;
    if (decision === 'CONTINUE_PRIME') return prime;
    const opened = await this.runs.openPrime(today, now, offSeenAt);
    await this.runs.supersede(opened.upTo);
    return opened.finishedAt ? null : opened;
  }
}
