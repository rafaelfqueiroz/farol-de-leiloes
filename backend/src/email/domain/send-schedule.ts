// SPEC-008 (#8): who sends next under the send rate. Sends are spaced evenly, so no second holds
// more than the rate; among the ones waiting, the lowest priority number goes first, then the
// earliest; one that cannot go out by its deadline is dropped at once. Pure (AR-05): the time comes
// in as an argument.

export interface Waiting {
  /** Lower goes first. */
  readonly priority: number;
  /** The latest instant it may still be sent, in epoch milliseconds. */
  readonly deadlineMs: number;
}

export interface ScheduleStep<W extends Waiting> {
  /** Cannot be sent by their deadline: refuse them. */
  readonly expired: W[];
  /** May send now. */
  readonly granted?: W;
  /** Still waiting, in order of arrival. */
  readonly waiting: W[];
  /** The earliest instant of the next send. */
  readonly nextSlotMs: number;
  /** How long until a send is possible, when somebody waits and none may go now. */
  readonly sleepMs?: number;
}

export function sendIntervalMs(maxPerSecond: number): number {
  return Math.ceil(1000 / maxPerSecond);
}

export function scheduleStep<W extends Waiting>(
  waiting: readonly W[],
  nowMs: number,
  nextSlotMs: number,
  intervalMs: number,
): ScheduleStep<W> {
  // A clock that went back must not push the next send further than one interval away.
  const slot = Math.min(nextSlotMs, nowMs + intervalMs);
  const earliest = Math.max(nowMs, slot);
  const expired = waiting.filter((entry) => entry.deadlineMs < earliest);
  const live = waiting.filter((entry) => entry.deadlineMs >= earliest);
  const [head, ...others] = live;
  if (!head) return { expired, waiting: live, nextSlotMs: slot };
  if (nowMs < slot) return { expired, waiting: live, nextSlotMs: slot, sleepMs: slot - nowMs };
  const granted = others.reduce(
    (best, entry) => (entry.priority < best.priority ? entry : best),
    head,
  );
  return {
    expired,
    granted,
    waiting: live.filter((entry) => entry !== granted),
    nextSlotMs: nowMs + intervalMs,
  };
}
