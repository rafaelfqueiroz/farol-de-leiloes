// SPEC-004 BR-004-29: what an alert is about. The run's reason CODES in, the outcome and the code
// that explains it out: never an exception's message, never a row, never a person (SC-15). The
// e-mail's sentences are in email/email-text.ts. Pure (AR-05).

export type AlertOutcome = 'FAILED' | 'REJECTED_LIST' | 'NO_NEW_LIST' | 'COLLECTION_BLOCKED';

/** Whether a run owes the admins an email, and for which outcome (BR-004-29). */
export function alertOutcomeOf(run: {
  outcome: string;
  alertedAt: Date | null;
  collection: { blocked: boolean };
}): AlertOutcome | null {
  if (run.alertedAt !== null) return null;
  if (
    run.outcome === 'FAILED' ||
    run.outcome === 'REJECTED_LIST' ||
    run.outcome === 'NO_NEW_LIST'
  ) {
    return run.outcome;
  }
  // NO_UPDATE sends nothing (DL-004-12). An applied run alerts only when its collection was blocked.
  return run.outcome === 'SUCCESS' && run.collection.blocked ? 'COLLECTION_BLOCKED' : null;
}

/** The reason codes the e-mail has a sentence for (email/email-text.ts). */
export type KnownReason =
  | 'LIST_BLOCKED'
  | 'LIST_UNREACHABLE'
  | 'NO_ATTEMPT'
  | 'APPLY_FAILED'
  | 'NO_NEW_LIST'
  | 'UNRECOGNISED_LAYOUT'
  | 'MISSING_COLUMNS'
  | 'NO_GENERATION_DATE'
  | 'MALFORMED_CSV'
  | 'GENERATION_DATE_IN_FUTURE'
  | 'EMPTY_LIST'
  | 'TOO_MANY_ROWS_WITHOUT_CODE'
  | 'UNREADABLE_PRICES'
  | 'TRUNCATED_LIST'
  | 'COLLECTION_BLOCKED';

/** Which code speaks for an outcome, best first: a decided run lists its codes in the order seen. */
const FAILED_PRIORITY: readonly KnownReason[] = [
  'LIST_BLOCKED',
  'APPLY_FAILED',
  'LIST_UNREACHABLE',
  'NO_ATTEMPT',
];
const REJECTED_CODES: readonly KnownReason[] = [
  'UNRECOGNISED_LAYOUT',
  'MISSING_COLUMNS',
  'NO_GENERATION_DATE',
  'MALFORMED_CSV',
  'GENERATION_DATE_IN_FUTURE',
  'EMPTY_LIST',
  'TOO_MANY_ROWS_WITHOUT_CODE',
  'UNREADABLE_PRICES',
  'TRUNCATED_LIST',
];

/** The code of `codes` that explains an alert of `outcome`; null when none is in the catalogue. */
export function primaryReason(outcome: AlertOutcome, codes: readonly string[]): KnownReason | null {
  if (outcome === 'COLLECTION_BLOCKED' || outcome === 'NO_NEW_LIST') return outcome;
  const wanted = outcome === 'FAILED' ? FAILED_PRIORITY : REJECTED_CODES;
  return wanted.find((code) => codes.includes(code)) ?? null;
}

export interface ImportAlertContent {
  /** `dd/mm/aaaa`, the run's Brasília day. */
  date: string;
  outcome: AlertOutcome;
  /** The code of the main reason; null when the catalogue knows none of the run's codes. */
  reason: KnownReason | null;
  /** Every code the run recorded (stable codes only, SC-15). */
  codes: string[];
}

/** `2026-11-23` -> `23/11/2026`. */
export function formatBrasiliaDay(brasiliaDate: string): string {
  const [year, month, day] = brasiliaDate.split('-');
  return `${day}/${month}/${year}`;
}

/** The content of the alert of a run: its day, outcome and reason, chosen by code (BR-004-29). */
export function alertContent(
  outcome: AlertOutcome,
  brasiliaDate: string,
  failureReasons: readonly string[],
): ImportAlertContent {
  return {
    date: formatBrasiliaDay(brasiliaDate),
    outcome,
    reason: primaryReason(outcome, failureReasons),
    codes: [...failureReasons],
  };
}
