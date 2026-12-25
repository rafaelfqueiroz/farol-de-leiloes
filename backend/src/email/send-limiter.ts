// SPEC-008 (#8): the send rate of the whole process, in front of the mail server. The rules are in
// domain/send-schedule.ts; this holds the queue and waits (AR-24: Clock and Sleeper, so specs run it
// in fake time). Each instance of the API has its own: with several, divide the rate between them.
import type { Clock } from '../common/clock/clock.js';
import type { Sleeper } from '../common/clock/sleeper.js';
import { scheduleStep, sendIntervalMs, type Waiting } from './domain/send-schedule.js';

interface Entry extends Waiting {
  readonly answer: (mayGo: boolean) => void;
}

export class SendLimiter {
  private waiting: Entry[] = [];
  private nextSlotMs = 0;
  private serving = false;
  private readonly intervalMs: number | undefined;

  constructor(
    private readonly clock: Clock,
    private readonly sleeper: Sleeper,
    maxPerSecond: number | undefined,
  ) {
    this.intervalMs = maxPerSecond === undefined ? undefined : sendIntervalMs(maxPerSecond);
  }

  /** True when the caller may send now; false when it could not by `deadlineMs`. */
  acquire(priority: number, deadlineMs: number): Promise<boolean> {
    const intervalMs = this.intervalMs;
    if (intervalMs === undefined) return Promise.resolve(true);
    return new Promise((answer) => {
      this.waiting.push({ priority, deadlineMs, answer });
      if (!this.serving) void this.serve(intervalMs);
    });
  }

  private async serve(intervalMs: number): Promise<void> {
    this.serving = true;
    while (this.waiting.length > 0) {
      const step = scheduleStep(
        this.waiting,
        this.clock.now().getTime(),
        this.nextSlotMs,
        intervalMs,
      );
      this.waiting = step.waiting;
      this.nextSlotMs = step.nextSlotMs;
      for (const entry of step.expired) entry.answer(false);
      step.granted?.answer(true);
      if (step.sleepMs !== undefined) await this.sleeper.sleep(step.sleepMs);
    }
    this.serving = false;
  }
}
