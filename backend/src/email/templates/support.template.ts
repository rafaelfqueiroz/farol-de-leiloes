// SPEC-009 BR-009-07, BR-009-10, BR-009-11 (#144): the two e-mails of a support request (boards E6
// and E7). What the requester typed (name, subject, message) is data: the renderer escapes it in the
// html, holds the name and the subject to one line in both parts, and keeps the message's own line
// breaks. The protocol is ours (domain/protocol.ts).
import {
  SUPPORT_CONFIRMATION_TEXT as CONFIRMATION,
  SUPPORT_NOTICE_TEXT as NOTICE,
} from '../email-text.js';
import { fill } from '../fill-text.js';
import type { Block, EmailContent } from '../layout/blocks.js';
import { accountName } from './account-name.js';

export interface SupportConfirmationInput {
  readonly protocol: string;
  readonly subject: string;
  readonly message: string;
}

export interface SupportNoticeInput extends SupportConfirmationInput {
  readonly requesterName: string;
  readonly requesterEmail: string;
}

/** The message under its label, as it was typed; the plain-text version quotes it. */
const messageBox = (label: string, message: string): Block => ({
  type: 'box',
  intro: label,
  strongIntro: true,
  text: message,
  keepLineBreaks: true,
  quoted: true,
});

/** BR-009-07: to the requester, at the account's current address: protocol, subject, a copy of the message. */
export function getSupportConfirmationEmail(input: SupportConfirmationInput): EmailContent {
  const { protocol } = input;
  return {
    subject: fill(CONFIRMATION.subject, { protocol }),
    heading: CONFIRMATION.heading,
    blocks: [
      { type: 'paragraph', text: CONFIRMATION.protocolSentence, strong: { protocol } },
      {
        type: 'fields',
        fields: [{ label: CONFIRMATION.protocol, value: protocol }],
        only: 'text',
        attached: true,
      },
      {
        type: 'fields',
        fields: [{ label: CONFIRMATION.requestSubject, value: input.subject }],
        attached: true,
      },
      messageBox(CONFIRMATION.message, input.message),
      { type: 'paragraph', text: CONFIRMATION.answered },
    ],
    footer: [CONFIRMATION.footer],
  };
}

/**
 * BR-009-10: to the support team: protocol, the requester's name and email, subject and message and
 * nothing else; nothing from the requester's data in the product is added.
 */
export function getSupportNoticeEmail(input: SupportNoticeInput): EmailContent {
  const { protocol } = input;
  return {
    subject: fill(NOTICE.subject, { protocol }),
    heading: NOTICE.heading,
    blocks: [
      {
        type: 'fields',
        fields: [
          { label: NOTICE.protocol, value: protocol },
          {
            label: NOTICE.requester,
            value: `${accountName(input.requesterName)} (${input.requesterEmail})`,
          },
          { label: NOTICE.requestSubject, value: input.subject },
        ],
      },
      messageBox(NOTICE.message, input.message),
    ],
    footer: [NOTICE.footer],
  };
}
