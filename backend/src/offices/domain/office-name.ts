// SPEC-011 BR-011-03: the name of an office. It is printed in e-mails to people outside the office, so
// it may hold nothing that a mail program turns into a link. Pure (AR-05).
import { isOneLine } from '../../common/text/single-line.js';
import { hasVisibleCharacter } from '../../users/contracts/person-name.js';

/** In code points, as the name of a person is counted. */
export const OFFICE_NAME_MAX_LENGTH = 80;

/** Characters Unicode says to leave undrawn: one inside "site.com" hides it from the check only. */
const UNDRAWN = /\p{Default_Ignorable_Code_Point}/gu;

/**
 * An address with its scheme, one that starts with "www.", or a word such as "site.com": a dot between
 * a character and two letters. "S.A." and "3.5" are not; "Cia.Ltda" is, and is written with a space.
 */
const LINK = /:\/\/|www\.|[^\s\p{P}][.。]\p{L}[\p{L}\p{M}]/iu;

function looksLikeLink(name: string): boolean {
  // NFKC: a full-width letter or dot is read as the plain one, as a mail program does.
  return LINK.test(name.replace(UNDRAWN, '').normalize('NFKC'));
}

/** Whether an office may have this name. The caller trims it first. */
export function isOfficeName(name: string): boolean {
  return (
    hasVisibleCharacter(name) &&
    Array.from(name).length <= OFFICE_NAME_MAX_LENGTH &&
    isOneLine(name) &&
    !looksLikeLink(name)
  );
}
