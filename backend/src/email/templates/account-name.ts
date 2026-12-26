// SPEC-008 part L: the account name as an e-mail prints it, so the greeting always renders on one
// line: held to one line and cut at the longest name an account holds.
import { toPersonName } from '../../users/domain/person-name.js';
import { GREETING_TEXT } from '../email-text.js';
import type { Block } from '../layout/blocks.js';

export function accountName(name: string | undefined): string {
  return toPersonName(name ?? '');
}

/** The first line of an e-mail to an account, the name in bold. */
export function greeting(name: string | undefined): Block {
  const shown = accountName(name);
  return shown === ''
    ? { type: 'paragraph', text: GREETING_TEXT.unnamed }
    : { type: 'paragraph', text: GREETING_TEXT.named, strong: { name: shown } };
}
