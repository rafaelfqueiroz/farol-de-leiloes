// SPEC-009 BR-009-15, BR-009-17, BR-009-19: the rules of an account's status change that are not
// framework concerns. Pure (AR-05, 100% branch, TS-24): what an admin may do to an account, and the
// reason's limits. The write itself is one conditional update (UsersService.deactivateAccount /
// reactivateAccount); these functions say what is asked of it and what its answer means.

export const STATUS_ACTIONS = ['deactivated', 'reactivated', 'closed'] as const;
export type StatusAction = (typeof STATUS_ACTIONS)[number];

/** BR-009-15: the reason of a deactivation is required; BR-009-17: a note on a reactivation is optional. */
export const REASON_LENGTH = { min: 3, max: 500 } as const;
export const NOTE_LENGTH = { max: 500 } as const;

/**
 * BR-009-19: an admin cannot deactivate the account they are signed in with. The ids are hexadecimal,
 * and the database reads every letter case as the same record, so they are compared without case: an
 * admin typing their own id in capitals is still themselves.
 */
export function isOwnAccount(adminAccountId: string, targetAccountId: string): boolean {
  return adminAccountId.toLowerCase() === targetAccountId.toLowerCase();
}

/** What the admin asks of an account in `status`: nothing but `active` -> `deactivated` and `deactivated` -> `active` (BR-009-21). */
export function allowedChange(status: string): StatusAction | null {
  if (status === 'active') return 'deactivated';
  if (status === 'deactivated') return 'reactivated';
  return null;
}

/**
 * Whether an action fits the status the account has NOW: deactivating needs `active`, reactivating
 * needs `deactivated`. A `closed` or `pending` account takes neither, and an exact repeat is refused
 * (a conflict, no second history entry).
 */
export function fitsStatus(action: StatusAction, status: string): boolean {
  if (action === 'closed') return canCloseOnRequest(status);
  return allowedChange(status) === action;
}

/**
 * SPEC-009 BR-009-22: an admin closes, and so erases, an account when its holder asked, and only a
 * DEACTIVATED one: the holder cannot close it themselves (every sign-in is refused, BR-001-16), while an
 * active one closes itself from its profile (SPEC-010 BR-010-13). Not part of `allowedChange`, which
 * answers the one change of BR-009-21 each status takes: this is a second, separate action.
 */
export function canCloseOnRequest(status: string): boolean {
  return status === 'deactivated';
}

/**
 * BR-009-22: the admin confirms by typing the e-mail of the account in full. Letter case and the spaces
 * around it do not count; an account that has no e-mail left (purged) matches nothing.
 */
export function emailMatches(typed: string, accountEmail: string | null): boolean {
  if (accountEmail === null) return false;
  const normalised = typed.trim().toLowerCase();
  return normalised !== '' && normalised === accountEmail.trim().toLowerCase();
}

/**
 * What a history entry shows as its reason or note (BR-009-17, SPEC-010 BR-010-15): the stored text;
 * empty when none was written; null when one was written and is gone, which only the purge of the
 * account does.
 */
export function shownReason(hasReason: boolean, text: string | undefined): string | null {
  if (!hasReason) return '';
  return text ?? null;
}
