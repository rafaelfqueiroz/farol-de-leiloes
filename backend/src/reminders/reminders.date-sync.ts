// SPEC-007 BR-007-18, BR-007-19: when the daily update completes (BR-004-23), the reminders of the
// properties whose dates or availability changed follow them. The rules are the delivery's own
// (`decideReminder`); this class only finds the properties and hands them over, so a reminder is
// never left waiting for a date that moved until the delivery job happens to meet it.
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import {
  DailyUpdateBus,
  type DailyUpdateCompleted,
} from '../auctions/import-runs/daily-update-bus.js';
import { PropertyChangeService } from '../auctions/changes/property-change.service.js';
import type { ChangeType } from '../auctions/domain/change-types.js';
import { jobErrorCode } from '../common/services/job-error-code.js';
import { RemindersService } from './reminders.service.js';

/** The changes that can move, remove or end a property's dates (BR-004-26). */
export const DATE_SYNC_CHANGES: ReadonlySet<ChangeType> = new Set<ChangeType>([
  'NEW_DATE',
  'BECAME_UNAVAILABLE',
  'MODALITY_OR_ROUND_CHANGED',
]);

/** Property numbers looked up in the reminders at a time. */
const CODES_PER_QUERY = 500;

@Injectable()
export class RemindersDateSync implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RemindersDateSync.name);
  private unsubscribe: (() => void) | null = null;

  constructor(
    private readonly bus: DailyUpdateBus,
    private readonly changes: PropertyChangeService,
    private readonly reminders: RemindersService,
  ) {}

  onModuleInit(): void {
    this.unsubscribe = this.bus.subscribe((event) => this.onDailyUpdate(event));
  }

  onModuleDestroy(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  /** Idempotent: a second run of the same day finds every reminder already in step. */
  async onDailyUpdate(event: DailyUpdateCompleted): Promise<void> {
    const entries = await this.changes.findByRun(event.importRunId);
    const codes = [
      ...new Set(
        entries.filter((entry) => DATE_SYNC_CHANGES.has(entry.type)).map((e) => e.propertyCode),
      ),
    ];
    let moved = 0;
    let cancelled = 0;
    let failed = 0;
    let errors = 0;
    for (let from = 0; from < codes.length; from += CODES_PER_QUERY) {
      const withReminders = await this.reminders.codesWithScheduledRemindersAcrossAccounts(
        codes.slice(from, from + CODES_PER_QUERY),
      );
      for (const code of withReminders) {
        try {
          const counts = await this.reminders.syncPropertyDates(code);
          moved += counts.moved;
          cancelled += counts.cancelled;
          failed += counts.failed;
        } catch (error) {
          errors += 1; // one property's failure never stops the others
          this.logger.error(`Reminder date sync failed for a property: ${jobErrorCode(error)}`);
        }
      }
    }
    // SC-15: counts only.
    this.logger.log(
      `Reminder date sync: ${codes.length} properties changed, ${moved} reminders moved, ${cancelled} cancelled, ${failed} failed, ${errors} errors`,
    );
  }
}
