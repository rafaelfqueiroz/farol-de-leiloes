// SPEC-008 (#8), AR-03, AR-04: the digest job's tick: what it does switched off, one tick at a time,
// and what is recorded. Fakes only (TS-03).
import { describe, expect, it, vi } from 'vitest';
import type { JobExecutionService } from '../../common/services/job-execution.service.js';
import type { SchedulerConfig } from '../../config/scheduler.config.js';
import type { DigestRunService } from './digest-run.service.js';
import type { DigestRunRecord } from './digest-runs.repository.js';
import { DigestJob } from './digest.job.js';

const finished = (counts: Record<string, number>) =>
  ({ kind: 'SEND', day: '2099-01-16', counts }) as unknown as DigestRunRecord;

function build(enabled = true) {
  const advance = vi.fn<() => Promise<DigestRunRecord | null>>().mockResolvedValue(null);
  const markSwitchedOff = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  const endIncomplete = vi.fn<() => Promise<DigestRunRecord[]>>().mockResolvedValue([]);
  const jobs = { recordExecution: vi.fn(), recordFailure: vi.fn() };
  const job = new DigestJob(
    { advance, markSwitchedOff, endIncomplete } as unknown as DigestRunService,
    jobs as unknown as JobExecutionService,
    { digest: { enabled } } as SchedulerConfig,
  );
  return { job, advance, markSwitchedOff, endIncomplete, jobs };
}

describe('DigestJob.tick', () => {
  it('AR-04: switched off, only notes it was seen off, once in the process', async () => {
    const { job, advance, markSwitchedOff, endIncomplete, jobs } = build(false);

    await job.tick();
    await job.tick();

    expect(markSwitchedOff).toHaveBeenCalledTimes(1);
    expect(advance).not.toHaveBeenCalled();
    expect(endIncomplete).not.toHaveBeenCalled();
    expect(jobs.recordExecution).not.toHaveBeenCalled();
    expect(jobs.recordFailure).not.toHaveBeenCalled();
  });

  it('a note that could not be written is written by the next tick', async () => {
    const { job, markSwitchedOff } = build(false);
    markSwitchedOff.mockRejectedValueOnce(new Error('down'));

    await job.tick();
    await job.tick();
    await job.tick();

    expect(markSwitchedOff).toHaveBeenCalledTimes(2);
  });

  it('switched on, notes nothing', async () => {
    const { job, markSwitchedOff } = build();

    await job.tick();

    expect(markSwitchedOff).not.toHaveBeenCalled();
  });

  it('a tick that finished no run records nothing', async () => {
    const { job, jobs } = build();

    await job.tick();

    expect(jobs.recordExecution).not.toHaveBeenCalled();
    expect(jobs.recordFailure).not.toHaveBeenCalled();
  });

  it('runs one tick at a time', async () => {
    const { job, advance } = build();
    let release: (value: null) => void = () => undefined;
    advance.mockReturnValueOnce(new Promise<null>((resolve) => (release = resolve)));

    const first = job.tick();
    await job.tick();
    release(null);
    await first;

    expect(advance).toHaveBeenCalledTimes(1);
  });

  it('AR-03: records a finished run, as failed when an account was given up', async () => {
    const { job, advance, jobs } = build();
    advance.mockResolvedValueOnce(finished({ SENT: 2 }));
    await job.tick();
    expect(jobs.recordExecution).toHaveBeenCalledWith('daily-digest', 'AUTO');

    advance.mockResolvedValueOnce(finished({ SENT: 1, FAILED: 1 }));
    await job.tick();
    expect(jobs.recordFailure).toHaveBeenCalledWith('daily-digest', 'AUTO', 'DIGEST_GAVE_UP');
  });

  it('AR-03: records as a failure each run its day ended before it finished', async () => {
    const { job, endIncomplete, jobs } = build();
    endIncomplete.mockResolvedValueOnce([finished({ SENT: 2 })]);

    await job.tick();
    await job.tick();

    expect(jobs.recordFailure.mock.calls).toEqual([['daily-digest', 'AUTO', 'DIGEST_INCOMPLETE']]);
    expect(jobs.recordExecution).not.toHaveBeenCalled();
  });

  it('AR-03: a tick that fails is recorded with a code, and the next one runs', async () => {
    const { job, advance, jobs } = build();
    advance.mockRejectedValueOnce(new TypeError('fulana.ficticia@example.test'));

    await job.tick();
    await job.tick();

    expect(jobs.recordFailure).toHaveBeenCalledWith('daily-digest', 'AUTO', 'TypeError');
    expect(advance).toHaveBeenCalledTimes(2);
  });
});
