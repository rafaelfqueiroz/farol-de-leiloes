// SPEC-011 BR-011-03: the name of an office. It is printed in e-mails to people outside the office, so
// it is one line of 1 to 80 characters with no link, address or phone number: the ones `LINK`, `IPV4`
// and `PHONE` below describe, and nothing else. Pure (AR-05).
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

/** Four groups of digits joined by dots, "192.0.2.10". "3.5" and "Lote 1.2.3" are not. */
const IPV4 = /\d+(?:[.。]\d+){3}/u;

/**
 * Ten or more digits, a Brazilian number with its area code, with nothing between them but spaces,
 * dots, hyphens or longer dashes, parentheses or a plus sign. A CPF has the same shape and is refused
 * with it, as a CNPJ is when it is written without its slash. A range of years, a CEP and a number with
 * no area code are shorter.
 */
const PHONE = /\d(?:[\s.。()+\p{Pd}\u2212]*\d){9}/u;

function hasContact(name: string): boolean {
  // NFKC: a full-width letter, digit or dot is read as the plain one.
  const read = name.replace(UNDRAWN, '').normalize('NFKC');
  return LINK.test(read) || IPV4.test(read) || PHONE.test(read);
}

/** Whether an office may have this name. The caller trims it first. */
export function isOfficeName(name: string): boolean {
  return (
    hasVisibleCharacter(name) &&
    Array.from(name).length <= OFFICE_NAME_MAX_LENGTH &&
    isOneLine(name) &&
    !hasContact(name)
  );
}
