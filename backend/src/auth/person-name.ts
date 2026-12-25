// BR-001-25: the rule for the name an account holds, in one place for the three ways in: sign-up,
// the profile update and Google. Pure (AR-05): no framework, no I/O.
import { singleLine } from '../common/text/single-line.js';

/** Longest name an account holds, counted in code points. */
export const NAME_MAX_LENGTH = 120;

/**
 * A name an outside source gave (Google), made to fit the rule: there is no form to send the
 * person back to, so it is rewritten instead of refused. Cut by code points, never inside one.
 */
export function toPersonName(raw: string): string {
  return Array.from(singleLine(raw)).slice(0, NAME_MAX_LENGTH).join('').trim();
}
