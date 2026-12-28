// SPEC-012 BR-012-20: the e-mail the owner of an office gets when a renewal payment fails (board E8;
// issue #11, frame M4), with a link to update the payment method. The name is the owner's own text.
import {
  COPY_LINK_TEXT,
  PAYMENT_FAILED_TEXT as TEXT,
  SUPPORT_CONTACT_TEXT,
} from '../email-text.js';
import { fill } from '../fill-text.js';
import type { EmailContent } from '../layout/blocks.js';
import { greeting } from './account-name.js';

export function getPaymentFailedEmail(
  name: string | undefined,
  planUrl: string,
  supportAddress: string,
  addressConfirmed: boolean,
): EmailContent {
  return {
    subject: TEXT.subject,
    heading: TEXT.heading,
    blocks: [
      greeting(name, addressConfirmed),
      { type: 'paragraph', text: TEXT.notCharged },
      { type: 'paragraph', text: TEXT.update },
      { type: 'button', label: TEXT.button, url: planUrl, textForm: 'url' },
      { type: 'copy-link', intro: COPY_LINK_TEXT, url: planUrl },
      { type: 'paragraph', text: TEXT.meanwhile },
    ],
    footer: [TEXT.footer, fill(SUPPORT_CONTACT_TEXT, { address: supportAddress })],
  };
}
