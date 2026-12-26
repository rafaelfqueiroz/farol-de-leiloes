// SPEC-008 part L: the account name as an e-mail prints it, so the greeting always renders on one
// line: held to one line and cut at the longest name an account holds.
import { toPersonName } from '../../users/domain/person-name.js';
import { GREETING_TEXT } from '../email-text.js';
import type { Block } from '../layout/blocks.js';

export function accountName(name: string | undefined): string {
  return toPersonName(name ?? '');
}

/**
 * The first line of an e-mail to an account, the name in bold. The name is used once the address is
 * confirmed (owner, 2026-12-25): each e-mail on the layout that greets passes the state here.
 */
export function greeting(name: string | undefined, addressConfirmed: boolean): Block {
  const shown = addressConfirmed ? accountName(name) : '';
  return shown === ''
    ? { type: 'paragraph', text: GREETING_TEXT.unnamed }
    : { type: 'paragraph', text: GREETING_TEXT.named, strong: { name: shown } };
}
