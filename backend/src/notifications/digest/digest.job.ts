// SPEC-008 BR-008-22, AR-03, AR-04, AR-25, AR-46 (#8): the daily digest job. It looks every minute,
// reading the database (the completion signal is not replayed after a restart), and works when the
// day's update has completed. Switched off (DIGEST_ENABLED), a process writes once to the run records
// alone: the note that it was, and no paging cursor left on an unfinished run. It reads nothing and
// touches no other collection. The note is what makes the digest start fresh when it is on again
// (domain/digest-policy.ts). One tick at a time in a process; two replicas are kept apart by each
// account's claim. A tick that had nothing to do records nothing; a run that ends, finished or cut
// off by the end of its day, or a tick that fails, is recorded. Logs carry counts and codes only
// (SC-15).
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { BRASILIA_TIME_ZONE } from '../../common/clock/brasilia-time.js';
import { RunMode } from '../../common/job-execution.js';
import { InJobContext } from '../../common/observability/job-context.js';
import { jobErrorCode } from '../../common/services/job-error-code.js';
import { JobExecutionService } from '../../common/services/job-execution.service.js';
import schedulerConfig, { type SchedulerConfig } from '../../config/scheduler.config.js';
import { DigestRunService } from './digest-run.service.js';
import type { DigestRunRecord } from './digest-runs.repository.js';

export const DIGEST_JOB = 'daily-digest';

@Injectable()
export class DigestJob {
  private readonly logger = new Logger(DigestJob.name);
  private running = false;
  private offNoted = false;

  constructor(
    private readonly runs: DigestRunService,
    private readonly jobs: JobExecutionService,
    @Inject(schedulerConfig.KEY) private readonly scheduler: SchedulerConfig,
  ) {}

  @Cron('* * * * *', { timeZone: BRASILIA_TIME_ZONE })
  @InJobContext(DIGEST_JOB)
  async tick(): Promise<void> {
    if (!this.scheduler.digest.enabled) return this.noteOff();
    if (this.running) return;
    this.running = true;
    try {
      for (const left of await this.runs.endIncomplete()) await this.reportIncomplete(left);
      const finished = await this.runs.advance();
      if (finished) await this.report(finished);
    } catch (error) {
      const code = jobErrorCode(error);
      this.logger.error(`${DIGEST_JOB} failed: ${code}`);
      await this.jobs.recordFailure(DIGEST_JOB, RunMode.AUTO, code);
    } finally {
      this.running = false;
    }
  }

  /** Once per process; a write that failed is made by the next tick. */
  private async noteOff(): Promise<void> {
    if (this.offNoted) return;
    try {
      await this.runs.markSwitchedOff();
      this.offNoted = true;
    } catch (error) {
      this.logger.error(`${DIGEST_JOB} could not note that it is off: ${jobErrorCode(error)}`);
    }
  }

  private async reportIncomplete({ day, counts }: DigestRunRecord): Promise<void> {
    this.logger.error(`Daily digest SEND of ${day} ended incomplete: ${JSON.stringify(counts)}`);
    await this.jobs.recordFailure(DIGEST_JOB, RunMode.AUTO, 'DIGEST_INCOMPLETE');
  }

  private async report({ kind, day, counts }: DigestRunRecord): Promise<void> {
    this.logger.log(`Daily digest ${kind} of ${day} ended: ${JSON.stringify(counts)}`);
    if (counts['FAILED']) {
      await this.jobs.recordFailure(DIGEST_JOB, RunMode.AUTO, 'DIGEST_GAVE_UP');
    } else {
      await this.jobs.recordExecution(DIGEST_JOB, RunMode.AUTO);
    }
  }
}
