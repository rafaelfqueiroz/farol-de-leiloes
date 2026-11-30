// SPEC-004 BR-004-27, SC-15: every failure code the import records on a run by design. The admins'
// page turns each into pt-BR text (AR-39); `frontend/test/structural/import-catalogue.test.ts`
// reads this list as text (plain single-quoted literals) and fails for a code without a text, and
// the type below fails `tsc` for a code of a source union that is missing here. A code outside the
// list (the class name of an unexpected error, `jobErrorCode`) gets the page's fallback text.
// Pure (AR-05): types and strings only.
import type { CaixaBlockReason, CaixaUnreachableReason } from '../caixa/caixa-access.js';
import type {
  APPLY_FAILED,
  LIST_BLOCKED,
  LIST_UNREACHABLE,
  NO_ATTEMPT,
  NO_NEW_LIST_CODE,
} from './import-schedule.js';
import type { ListRejectionReason } from './list-validator.js';

/** A resume found the list half-applied by a process that is gone (BR-004-07). */
export const APPLY_INTERRUPTED = 'APPLY_INTERRUPTED';

export const IMPORT_FAILURE_REASONS = [
  // how a day is decided (BR-004-03)
  'LIST_BLOCKED',
  'LIST_UNREACHABLE',
  'NO_ATTEMPT',
  'APPLY_FAILED',
  'NO_NEW_LIST',
  // the apply
  'APPLY_INTERRUPTED',
  'SweepAbortedError',
  'UNKNOWN_ERROR',
  // the list validator (BR-004-04)
  'UNRECOGNISED_LAYOUT',
  'MISSING_COLUMNS',
  'NO_GENERATION_DATE',
  'MALFORMED_CSV',
  'EMPTY_LIST',
  'GENERATION_DATE_IN_FUTURE',
  'TOO_MANY_ROWS_WITHOUT_CODE',
  'UNREADABLE_PRICES',
  'TRUNCATED_LIST',
  // Caixa refused the request (BR-004-20)
  'HTTP_401',
  'HTTP_403',
  'HTTP_407',
  'HTTP_429',
  'HTTP_451',
  'HTTP_503',
  'RETRY_AFTER',
  'CHALLENGE_PAGE',
  'REDIRECT_OFF_SITE',
  // Caixa could not be reached (BR-004-21)
  'TIMEOUT',
  'NETWORK',
  'HTTP_STATUS',
  'RESPONSE_TOO_LARGE',
  'TOO_MANY_REDIRECTS',
] as const;

type SourceReason =
  | typeof APPLY_FAILED
  | typeof LIST_BLOCKED
  | typeof LIST_UNREACHABLE
  | typeof NO_ATTEMPT
  | typeof NO_NEW_LIST_CODE
  | typeof APPLY_INTERRUPTED
  | ListRejectionReason
  | CaixaBlockReason
  | CaixaUnreachableReason;

type Unlisted = Exclude<SourceReason, (typeof IMPORT_FAILURE_REASONS)[number]>;

/** Does not type-check while a source code is missing from the list. */
export const ALL_REASONS_LISTED: [Unlisted] extends [never] ? true : Unlisted = true;
