// SPEC-004 BR-004-29: the e-mail every platform admin gets when the Caixa import of a day ends badly
// (board E9). Fixed text plus the day and the codes of the run: nothing from a list, no personal
// data. It cannot be turned off, and the body names no address to answer to.
import type { ImportAlertContent } from '../../auctions/domain/import-alert-content.js';
import { IMPORT_ALERT_TEXT as TEXT } from '../email-text.js';
import { fill } from '../fill-text.js';
import type { EmailContent } from '../layout/blocks.js';

export function getImportAlertEmail(alert: ImportAlertContent): EmailContent {
  const outcome = TEXT.outcomes[alert.outcome];
  return {
    subject: fill(TEXT.subject, { outcome: outcome.toLowerCase(), date: alert.date }),
    heading: fill(TEXT.heading, { outcome }),
    tone: 'alert',
    blocks: [
      {
        type: 'fields',
        fields: [
          { label: TEXT.day, value: alert.date },
          { label: TEXT.result, value: outcome },
          {
            label: TEXT.reason,
            value: alert.reason === null ? TEXT.unknownReason : TEXT.reasons[alert.reason],
          },
        ],
      },
      { type: 'paragraph', text: TEXT.unchanged },
      {
        type: 'box',
        intro: TEXT.codes,
        text: alert.codes.length === 0 ? TEXT.noCodes : alert.codes.join(', '),
      },
    ],
    footer: [TEXT.footer],
  };
}
