import { Sleeper } from '../../src/common/clock/sleeper.js';
import type { FakeClock } from './fake-clock.js';

/**
 * TS-06: a `Sleeper` that never waits: a pause moves the FakeClock forward by its length and ends
 * on the next turn of the microtask queue.
 */
export class InstantSleeper extends Sleeper {
  /** Every pause that was asked for, in order. */
  readonly sleeps: number[] = [];

  constructor(private readonly clock: FakeClock) {
    super();
  }

  sleep(milliseconds: number): Promise<void> {
    this.sleeps.push(milliseconds);
    return Promise.resolve().then(() => this.clock.advance(milliseconds));
  }
}
