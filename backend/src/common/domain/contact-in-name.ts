// SPEC-011 BR-011-03, BR-011-39: a link, an address or a phone number inside a name that is printed in an
// e-mail to somebody else. An office may not have such a name; the name of a person is not refused, and
// the e-mail prints another word in its place. Pure (AR-05).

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

/** Whether the name has a link, an IP address or a phone number. */
export function hasContact(name: string): boolean {
  // NFKC: a full-width letter, digit or dot is read as the plain one.
  const read = name.replace(UNDRAWN, '').normalize('NFKC');
  return LINK.test(read) || IPV4.test(read) || PHONE.test(read);
}
