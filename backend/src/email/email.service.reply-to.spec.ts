// The owner's decision of 2026-12-25: an automatic e-mail names no Reply-To, because it does not come
// from a mailbox anybody reads. The two support e-mails do: the confirmation replies to the support
// mailbox (SUPPORT_EMAIL) and the notice to that mailbox replies to the requester (SPEC-009
// BR-009-07, BR-009-10). Fake values only (TS-27).
import { describe, expect, it } from 'vitest';
import { FakeMailer } from '../../test/fakes/fake-mailer.js';
import { testConfigService } from '../../test/support/test-env.js';
import { EmailService } from './email.service.js';

const MAILBOX = 'equipe-ficticia@example.test';
const ADDRESS = 'fulana.ficticia@example.test';
const support = { protocol: 'FL-2026-000001', subject: 'Assunto', message: 'Mensagem' };

const AUTOMATIC: [string, (service: EmailService) => Promise<unknown>][] = [
  ['verification', (s) => s.sendVerificationEmail(ADDRESS, 'token-ficticio', 'Fulana')],
  ['password-recovery', (s) => s.sendPasswordResetEmail(ADDRESS, 'token-ficticio', 'Fulana', true)],
  [
    'reminder',
    (s) =>
      s.sendReminderEmail(ADDRESS, {
        userName: 'Fulana',
        auctionTitle: null,
        auctionCode: 'A-1',
        auctionCity: null,
        auctionState: null,
        round: null,
        description: null,
        sendAt: new Date('2026-12-15T13:00:00Z'),
      }),
  ],
  ['payment-failed', (s) => s.sendPaymentFailedEmail(ADDRESS, 'Fulana', true)],
  [
    'digest',
    (s) =>
      s.sendDigestEmail(ADDRESS, {
        subject: 'Assunto',
        text: 'Texto',
        unsubscribeUrl: 'https://farol.example.test/api/unsubscribe/token-ficticio',
      }),
  ],
  [
    'import-alert',
    (s) =>
      s.sendImportAlertEmail(ADDRESS, {
        date: '15/01/2027',
        outcome: 'FAILED',
        reason: 'LIST_BLOCKED',
        codes: ['LIST_BLOCKED'],
      }),
  ],
];

function setup() {
  const mailer = new FakeMailer();
  const service = new EmailService(testConfigService({ SUPPORT_EMAIL: MAILBOX }), mailer);
  return { mailer, service };
}

describe('the Reply-To of an e-mail', () => {
  it.each(AUTOMATIC)('is absent from the automatic %s e-mail', async (type, send) => {
    const { mailer, service } = setup();

    await send(service);

    expect(mailer.sent.map((mail) => mail.type)).toEqual([type]);
    expect(mailer.sent[0]).not.toHaveProperty('replyTo');
  });

  it('is the support mailbox on the confirmation to the requester (BR-009-07)', async () => {
    const { mailer, service } = setup();

    await service.sendSupportConfirmationEmail({ ...support, to: ADDRESS });

    expect(mailer.sent.map((mail) => [mail.type, mail.replyTo])).toEqual([
      ['support-confirmation', MAILBOX],
    ]);
  });

  it('is the requester on the notice to the support team (BR-009-10)', async () => {
    const { mailer, service } = setup();

    await service.sendSupportNoticeEmail({
      ...support,
      to: MAILBOX,
      requesterName: 'Fulana',
      requesterEmail: ADDRESS,
    });

    expect(mailer.sent.map((mail) => [mail.type, mail.replyTo])).toEqual([
      ['support-notice', ADDRESS],
    ]);
  });
});
