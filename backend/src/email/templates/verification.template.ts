// The two e-mails of an account: confirmation of the address (board E3) and password recovery
// (board E5). The link is the one way through either: the button, the address to copy and the text
// part all carry it. #144: the account name is text a person typed, escaped like every value.
import {
  COPY_LINK_TEXT,
  PASSWORD_RECOVERY_TEXT as RECOVERY,
  SUPPORT_CONTACT_TEXT,
  VERIFICATION_TEXT as VERIFICATION,
} from '../email-text.js';
import { fill } from '../fill-text.js';
import type { EmailContent } from '../layout/blocks.js';
import { greeting } from './account-name.js';

export function getVerificationEmail(
  name: string,
  url: string,
  supportAddress: string,
): EmailContent {
  return {
    subject: VERIFICATION.subject,
    heading: VERIFICATION.heading,
    blocks: [
      greeting(name, false), // the e-mail that asks for the address to be confirmed
      { type: 'paragraph', text: VERIFICATION.thanks },
      { type: 'paragraph', text: VERIFICATION.ask, only: 'html' },
      { type: 'paragraph', text: VERIFICATION.askInText, only: 'text' },
      { type: 'button', label: VERIFICATION.button, url, textForm: 'url' },
      { type: 'copy-link', intro: COPY_LINK_TEXT, url },
      { type: 'deadline', text: VERIFICATION.deadline },
    ],
    footer: [VERIFICATION.ignore, fill(SUPPORT_CONTACT_TEXT, { address: supportAddress })],
  };
}

export function getPasswordResetEmail(
  name: string,
  url: string,
  supportAddress: string,
  addressConfirmed: boolean,
): EmailContent {
  return {
    subject: RECOVERY.subject,
    heading: RECOVERY.heading,
    blocks: [
      greeting(name, addressConfirmed),
      { type: 'paragraph', text: RECOVERY.received },
      { type: 'paragraph', text: RECOVERY.ask, only: 'html' },
      { type: 'paragraph', text: RECOVERY.askInText, only: 'text' },
      { type: 'button', label: RECOVERY.button, url, textForm: 'url' },
      { type: 'copy-link', intro: COPY_LINK_TEXT, url },
      { type: 'deadline', text: RECOVERY.deadline },
    ],
    footer: [RECOVERY.ignore, fill(SUPPORT_CONTACT_TEXT, { address: supportAddress })],
  };
}
