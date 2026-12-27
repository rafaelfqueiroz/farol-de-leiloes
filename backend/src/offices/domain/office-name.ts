// SPEC-011 BR-011-03: the name of an office. It is printed in e-mails to people outside the office, so
// it is one line of 1 to 80 characters with no link, address or phone number: the ones `hasContact`
// finds, and nothing else. Pure (AR-05).
import { hasContact } from '../../common/domain/contact-in-name.js';
import { isOneLine } from '../../common/text/single-line.js';
import { hasVisibleCharacter } from '../../users/contracts/person-name.js';

/** In code points, as the name of a person is counted. */
export const OFFICE_NAME_MAX_LENGTH = 80;

/** Whether an office may have this name. The caller trims it first. */
export function isOfficeName(name: string): boolean {
  return (
    hasVisibleCharacter(name) &&
    Array.from(name).length <= OFFICE_NAME_MAX_LENGTH &&
    isOneLine(name) &&
    !hasContact(name)
  );
}
