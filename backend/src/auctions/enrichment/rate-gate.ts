// SPEC-004 BR-004-18, SC-24: the one gate every request of the detail collection passes. It makes
// two promises, whichever worker asks and whatever the request is (a page, a photo, a document):
//
//   - at most `concurrency` requests are in flight at once;
//   - two request SENDS are at least `minPauseMs` apart: a fixed interval, never randomised, so an
//     operator can verify the rate from the log (docs/runbooks/caixa-import.md).
//
// The pause is measured where Caixa sees it, at the send, not at an admission: what a request must
// do first (check the lease, persist its count) takes as long as the database takes, and would
// otherwise let two admitted requests leave together. So starting is one lock, held in this order:
//
//   1. wait for a free slot and until the last send + the pause;
//   2. run the request's prerequisites;
//   3. with NO await in between, take the instant and call `send`;
//
// and the lock is released once the request is on its way (not when it ends), so the others may
// follow while it is in flight. Time comes from the injected Clock and the waiting from the
// injected Sleeper (AR-24), so a spec drives it in fake time.
import { Clock } from '../../common/clock/clock.js';
import { Sleeper } from '../../common/clock/sleeper.js';

export interface RateGateLimits {
  concurrency: number;
  minPauseMs: number;
}

/** What a request learns as it is sent. */
export interface GateSlot {
  /** The instant of the send. */
  startedAt: Date;
}

export interface GatedRequest<T> {
  /** What must succeed before the send; it may take any time. A throw sends nothing. */
  prepare?: () => Promise<void>;
  /**
   * Sends the request. It must do so SYNCHRONOUSLY (not after an await of its own); a synchronous
   * throw means nothing was sent, so the pause does not count from it.
   */
  send: (slot: GateSlot) => Promise<T>;
}

export class RateGate {
  private inFlight = 0;
  private lastSendMs: number | null = null;
  private readonly released: (() => void)[] = [];
  /** The start of the previous request: the next one begins only after it. */
  private starts: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly clock: Clock,
    private readonly sleeper: Sleeper,
    private readonly limits: RateGateLimits,
  ) {}

  /** Sends `request` once the gate lets it; the slot is freed when it settles, however it ends. */
  async run<T>(request: GatedRequest<T>): Promise<T> {
    const starting = this.starts.then(() => this.start(request));
    // A request that could not start (a lease lost, a stopped pass) must not wedge the queue.
    this.starts = starting.catch(() => undefined);
    const { sent } = await starting;
    try {
      return await sent;
    } finally {
      this.release();
    }
  }

  /** The answer is wrapped so that the start lock does not wait for it. */
  private async start<T>({ prepare, send }: GatedRequest<T>): Promise<{ sent: Promise<T> }> {
    // Starts are serial, so in-flight only goes DOWN while this one waits: the check holds.
    while (this.inFlight >= this.limits.concurrency) {
      await new Promise<void>((resolve) => this.released.push(resolve));
    }
    for (;;) {
      const wait =
        this.lastSendMs === null
          ? 0
          : this.lastSendMs + this.limits.minPauseMs - this.clock.now().getTime();
      if (wait <= 0) break;
      await this.sleeper.sleep(wait);
    }
    await prepare?.();
    // No await from here to the send.
    const startedAt = this.clock.now();
    const sent = send({ startedAt });
    this.lastSendMs = startedAt.getTime();
    this.inFlight++;
    sent.catch(() => undefined); // `run` awaits it and reports it
    return { sent };
  }

  private release(): void {
    this.inFlight--;
    this.released.shift()?.();
  }
}
