// SPEC-007 BR-007-17: the life cycle of a reminder, and how it maps to the legacy `status` the
// previous release still reads (AR-28: expand now, contract later). Pure (AR-05).

/** BR-007-17: where a reminder stands. SENDING is the claim a delivery holds while it sends. */
export enum ReminderState {
  SCHEDULED = 'SCHEDULED',
  SENDING = 'SENDING',
  SENT = 'SENT',
  FAILED = 'FAILED',
  CANCELLED = 'CANCELLED',
}

/** BR-007-19: why a reminder was cancelled by the platform (an account's closure has none). */
export enum ReminderCancelReason {
  PROPERTY_UNAVAILABLE = 'PROPERTY_UNAVAILABLE',
  DATE_REMOVED = 'DATE_REMOVED',
  /** An identical SCHEDULED reminder (same round and lead) already exists: this one is redundant. */
  DUPLICATE = 'DUPLICATE',
}

/**
 * LEGACY (AR-28): the previous release's status. Kept in sync with `state` until the contract step
 * drops it, so a rollback to that release (its scheduler and its UI) keeps working.
 */
export enum ReminderStatus {
  PENDING = 'PENDING',
  SENT = 'SENT',
  CANCELLED = 'CANCELLED',
}

/** The legacy status a state is written with: a failed reminder is, to the old release, over. */
export function legacyStatusOf(state: ReminderState): ReminderStatus {
  switch (state) {
    case ReminderState.SCHEDULED:
    case ReminderState.SENDING:
      return ReminderStatus.PENDING;
    case ReminderState.SENT:
      return ReminderStatus.SENT;
    case ReminderState.FAILED:
    case ReminderState.CANCELLED:
      return ReminderStatus.CANCELLED;
  }
}

/**
 * The state of a stored reminder. A row the previous release wrote after the migration (a rollback
 * and a new deploy) has no `state`: it is read from its legacy status. AR-28: until the contract
 * step the previous release's last word wins, so a stored `state` that disagrees with the legacy
 * `status` (the old scheduler marked it SENT, the old closure CANCELLED) is read from the status.
 */
export function stateOfStored(stored: {
  state?: ReminderState | null;
  status: ReminderStatus;
}): ReminderState {
  if (stored.state && legacyStatusOf(stored.state) === stored.status) return stored.state;
  switch (stored.status) {
    case ReminderStatus.SENT:
      return ReminderState.SENT;
    case ReminderStatus.CANCELLED:
      return ReminderState.CANCELLED;
    case ReminderStatus.PENDING:
      return ReminderState.SCHEDULED;
  }
}
