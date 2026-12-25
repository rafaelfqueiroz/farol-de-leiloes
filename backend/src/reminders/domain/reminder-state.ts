// SPEC-007 BR-007-17: the life cycle of a reminder. Pure (AR-05). The previous release's `status`
// is gone (AR-28 contract, migration 0019 reconciled the rows and removed it).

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
  /** SPEC-008 BR-008-06: reminder e-mails are off in the account's notification preferences. */
  REMINDER_EMAILS_OFF = 'REMINDER_EMAILS_OFF',
}
