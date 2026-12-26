// The rule for the name an account holds (the field BR-001-25 names), in one place for the three
// ways in: sign-up, the profile update and Google. Pure (AR-05): no framework, no I/O.
import { singleLine } from '../../common/text/single-line.js';

/** Longest name an account holds, in code points: every character counts. */
export const NAME_MAX_LENGTH = 120;

/**
 * A letter, number, punctuation mark or symbol that draws something: not one Unicode says to leave
 * undrawn (Default_Ignorable_Code_Point, the Hangul fillers among them), nor one of those that are
 * blank by name and carry no such property (BRAILLE PATTERN BLANK, MUSICAL SYMBOL NULL NOTEHEAD,
 * EGYPTIAN HIEROGLYPH FULL BLANK and HALF BLANK). Fonts may still draw another one as blank.
 */
const VISIBLE_CHARACTER =
  /(?![\p{Default_Ignorable_Code_Point}\u2800\u{1D159}\u{13441}\u{13442}])[\p{L}\p{N}\p{P}\p{S}]/u;

export function isWithinNameLimit(name: string): boolean {
  return Array.from(name).length <= NAME_MAX_LENGTH;
}

/**
 * Whether `name` has at least one visible character. Spaces, controls, format characters (the
 * zero-width joiner too) and marks do not count, and are accepted beside one that does.
 */
export function hasVisibleCharacter(name: string): boolean {
  return VISIBLE_CHARACTER.test(name);
}

/**
 * A name an outside source gave (Google), made to fit the rule: there is no form to send the
 * person back to, so it is rewritten instead of refused. Cut by code points, never inside one, and
 * empty when nothing visible is left, for the caller's fallback.
 */
export function toPersonName(raw: string): string {
  const fitted = Array.from(singleLine(raw)).slice(0, NAME_MAX_LENGTH).join('').trim();
  return hasVisibleCharacter(fitted) ? fitted : '';
}
