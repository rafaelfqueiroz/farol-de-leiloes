// SPEC-008 part L: composes the e-mails of the product with fictitious data and writes each as a
// .eml file. Nothing is sent: nodemailer builds the message in memory and the file is the only
// output. The HTML and the text are the ones production composes (the same template and renderer).
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as nodemailer from 'nodemailer';
import { alertContent, type AlertOutcome } from '../../src/auctions/domain/import-alert-content.js';
import { renderEmail, type RenderedEmail } from '../../src/email/layout/render-email.js';
import { PREFERENCES_PATH } from '../../src/email/site-paths.js';
import { getImportAlertEmail } from '../../src/email/templates/import-alert.template.js';
import { getPaymentFailedEmail } from '../../src/email/templates/payment-failed.template.js';
import {
  getSupportConfirmationEmail,
  getSupportNoticeEmail,
} from '../../src/email/templates/support.template.js';
import {
  getPasswordResetEmail,
  getVerificationEmail,
} from '../../src/email/templates/verification.template.js';
import { getReminderEmail } from '../../src/reminders/templates/reminder.template.js';

/** A site that does not exist (RFC 2606): the samples' links lead nowhere. */
const SITE = 'https://farol.example.test';
const FROM = 'Farol dos Leilões <avisos@farol.example.test>';
const TO = 'admin@example.test';
/** The support mailbox the e-mails print: fictitious, as the site is. */
const SUPPORT_ADDRESS = 'suporte@farol.example.test';
const DAY = '2027-01-15';

const importAlert = (outcome: AlertOutcome, code: string) =>
  renderEmail(getImportAlertEmail(alertContent(outcome, DAY, [code])), SITE);

// The person and the request the boards draw (TS-27).
const NAME = 'Ana';
const SUPPORT = {
  protocol: 'FL-2027-000123',
  subject: 'Página do imóvel não abre',
  message: 'Não consigo abrir a página de um imóvel.\nAparece uma tela em branco.',
};

const recovery = (addressConfirmed: boolean) =>
  renderEmail(
    getPasswordResetEmail(
      NAME,
      `${SITE}/reset-password/exemplo-ficticio`,
      SUPPORT_ADDRESS,
      addressConfirmed,
    ),
    SITE,
  );

// The property and the dates of board E2 (TS-27): 10h00 in Brasília.
const reminder = () =>
  renderEmail(
    getReminderEmail({
      userName: NAME,
      addressConfirmed: true,
      property: {
        code: '0000000000001',
        propertyType: 'Casa',
        address: { neighborhood: 'Lagoa Nova', city: 'Natal', state: 'RN' },
      },
      round: { label: '2º Leilão', dateAt: new Date('2027-02-10T13:00:00.000Z') },
      description: 'Visitar o imóvel antes.',
      sendAt: new Date('2027-02-09T13:00:00.000Z'),
      propertyUrl: `${SITE}/auction/0000000000001`,
      preferencesUrl: `${SITE}${PREFERENCES_PATH}`,
      unsubscribeUrl: `${SITE}/avisos/cancelar#exemplo-ficticio`,
      supportAddress: SUPPORT_ADDRESS,
    }),
    SITE,
  );

/** The one-click address of the optional e-mails' samples, as the header names it. */
const ONE_CLICK: Record<string, string> = {
  reminder: `${SITE}/api/unsubscribe/exemplo-ficticio`,
};

const SAMPLES: Record<string, () => RenderedEmail> = {
  reminder,
  verification: () =>
    renderEmail(
      getVerificationEmail(`${SITE}/verify-email/exemplo-ficticio`, SUPPORT_ADDRESS),
      SITE,
    ),
  'password-recovery': () => recovery(true),
  // The same e-mail to an address not confirmed: it greets without the name.
  'password-recovery-unconfirmed': () => recovery(false),
  'support-confirmation': () => renderEmail(getSupportConfirmationEmail(SUPPORT), SITE),
  'support-notice': () =>
    renderEmail(
      getSupportNoticeEmail({
        ...SUPPORT,
        requesterName: 'Ana Exemplo',
        requesterEmail: 'ana@example.test',
      }),
      SITE,
    ),
  'payment-failed': () =>
    renderEmail(getPaymentFailedEmail(NAME, `${SITE}/office/plan`, SUPPORT_ADDRESS, true), SITE),
  'import-alert-failed': () => importAlert('FAILED', 'LIST_BLOCKED'),
  'import-alert-rejected-list': () => importAlert('REJECTED_LIST', 'TRUNCATED_LIST'),
  'import-alert-no-new-list': () => importAlert('NO_NEW_LIST', 'NO_NEW_LIST'),
  'import-alert-blocked-collection': () => importAlert('COLLECTION_BLOCKED', 'COLLECTION_BLOCKED'),
};

export interface SampleOptions {
  /** The folder the files go to; made when absent. */
  out: string;
  /** For a person who sends a sample to their own mailbox. */
  from?: string;
  to?: string;
}

/** Writes the samples and answers the paths of the files. */
export async function writeEmailSamples({
  out,
  from = FROM,
  to = TO,
}: SampleOptions): Promise<string[]> {
  const composer = nodemailer.createTransport({
    streamTransport: true,
    buffer: true,
    newline: 'windows',
  });
  await mkdir(out, { recursive: true });
  return Promise.all(
    Object.entries(SAMPLES).map(async ([name, render]) => {
      const { subject, html, text } = render();
      const unsubscribe = ONE_CLICK[name];
      const { message } = await composer.sendMail({
        from,
        to,
        subject,
        html,
        text,
        // RFC 8058, as SmtpMailer writes it: what the DKIM check of the runbook looks for.
        ...(unsubscribe === undefined
          ? {}
          : {
              list: { unsubscribe },
              headers: { 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
            }),
      });
      const file = join(out, `${name}.eml`);
      await writeFile(file, message as Buffer);
      return file;
    }),
  );
}
