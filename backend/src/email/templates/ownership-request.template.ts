// SPEC-011 BR-011-39: the e-mail to the colleague whom the owner of an office asks to take it over
// (issue #11, frame M3). It says what the request does to the plan (SPEC-012 BR-012-31). The owner's
// name and the office's are people's own text; the link carries no token: accepting takes the
// colleague's own session.
import { formatBrasiliaDate } from '../../common/clock/brasilia-time.js';
import {
  GREETING_TEXT,
  OWNERSHIP_REQUEST_TEXT as TEXT,
  SUPPORT_CONTACT_TEXT,
} from '../email-text.js';
import { fill } from '../fill-text.js';
import type { EmailContent } from '../layout/blocks.js';
import { accountName } from './account-name.js';

export interface OwnershipRequestInput {
  /** The name of the owner who asks. */
  readonly ownerName: string;
  readonly officeName: string;
  readonly until: Date;
  /** The office is read-only, because its plan ended (BR-012-28). */
  readonly planEnded: boolean;
}

export function getOwnershipRequestEmail(
  { ownerName, officeName, until, planEnded }: OwnershipRequestInput,
  officeUrl: string,
  supportAddress: string,
): EmailContent {
  const name = accountName(ownerName) || TEXT.noName;
  const paragraph = (text: string) => ({ type: 'paragraph', text }) as const;
  return {
    subject: fill(TEXT.subject, { office: officeName }),
    heading: fill(TEXT.heading, { name }),
    blocks: [
      paragraph(GREETING_TEXT.unnamed), // BR-008-44
      paragraph(fill(TEXT.asked, { name, office: officeName })),
      paragraph(planEnded ? TEXT.planEnded : TEXT.plan),
      { type: 'button', label: TEXT.button, url: officeUrl, textForm: 'labelled' },
      paragraph(fill(TEXT.deadline, { date: formatBrasiliaDate(until) })),
    ],
    footer: [TEXT.footer, fill(SUPPORT_CONTACT_TEXT, { address: supportAddress })],
  };
}
