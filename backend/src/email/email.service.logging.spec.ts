// SC-15 / AR-46: EmailService logs no address, name, token URL or support text, in the development
// simulation (no SMTP) in every environment or when mail is sent. Fake values only (TS-27).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EmailService } from './email.service.js';
import { SmtpMailer } from './smtp-mailer.js';
import { FakeClock } from '../../test/fakes/fake-clock.js';
import { FakeMailer } from '../../test/fakes/fake-mailer.js';
import { InstantSleeper } from '../../test/fakes/instant-sleeper.js';
import { testConfigService } from '../../test/support/test-env.js';
import type { ConfigService } from '@nestjs/config';
import { expectNoneLogged, spyOnLogger } from '../../test/support/logger-spy.js';

const EMAIL = 'fulana.ficticia@example.test';
const SUPPORT = 'suporte-ficticio@example.test';
const NAME = 'Fulana Ficticia';
const TOKEN = 'token-ficticio-123';
const TITLE = 'titulo-ficticio';
const TEXT = 'descricao-ficticia-privada';
const PERSONAL = [EMAIL, SUPPORT, NAME, TOKEN, TITLE, TEXT, 'Natal'];
const reminder: Parameters<EmailService['sendReminderEmail']>[1] = {
  userName: NAME,
  addressConfirmed: true,
  property: { code: 'A-1', title: 'Casa ficticia', address: { city: 'Natal', state: 'RN' } },
  round: null,
  description: TEXT,
  sendAt: new Date('2026-01-26T13:00:00.000Z'),
};

const alert = {
  date: '23/11/2026',
  outcome: 'FAILED' as const,
  reason: 'LIST_BLOCKED' as const,
  codes: ['LIST_BLOCKED', 'HTTP_403', '<script>'],
};

// No SMTP key at all: the transporter is never built.
function configWith(nodeEnv: string) {
  return {
    get: (key: string) =>
      key === 'NODE_ENV' ? nodeEnv : key === 'FRONTEND_URL' ? 'http://localhost:3001' : undefined,
  } as unknown as ConfigService<never, true>;
}

afterEach(() => vi.restoreAllMocks());

async function sendAll(service: EmailService) {
  await service.sendVerificationEmail(EMAIL, TOKEN, NAME);
  await service.sendPasswordResetEmail(EMAIL, TOKEN, NAME, true);
  await service.sendSupportConfirmationEmail({
    to: EMAIL,
    protocol: 'FL-2026-000001',
    subject: TITLE,
    message: TEXT,
  });
  await service.sendSupportNoticeEmail({
    to: SUPPORT,
    protocol: 'FL-2026-000001',
    requesterName: NAME,
    requesterEmail: EMAIL,
    subject: TITLE,
    message: TEXT,
  });
  await service.sendReminderEmail(EMAIL, reminder);
  await service.sendPaymentFailedEmail(EMAIL, NAME, true);
  await service.sendImportAlertEmail(EMAIL, alert);
}

describe('EmailService logging', () => {
  it.each(['development', 'test', 'production'])(
    'SC-15 / SC-16: logs no personal data or token links in %s without SMTP',
    async (env) => {
      const logger = spyOnLogger();
      const config = configWith(env);
      const clock = new FakeClock();
      const service = new EmailService(
        config,
        new SmtpMailer(config, clock, new InstantSleeper(clock)),
      );
      await sendAll(service);
      const logged = logger.loggedText();
      expectNoneLogged(logged, [
        ...PERSONAL,
        'http://localhost:3001',
        '/verify-email/',
        '/reset-password/',
      ]);
      expect(logged).toContain('Verification email simulated (SMTP not configured)');
      expect(logged).toContain('Password reset email simulated (SMTP not configured)');
      expect(logged).toContain('Payment failed email simulated (SMTP not configured)');
      expect(logged).toContain('Support confirmation email simulated (SMTP not configured)');
      expect(logged).toContain('Support notice email simulated (SMTP not configured)');
      expect(logged).toContain('Import alert email simulated (SMTP not configured)');
    },
  );

  function build() {
    const mailer = new FakeMailer();
    return { mailer, service: new EmailService(testConfigService(), mailer) };
  }

  it('logs no personal data when mail is sent, and gives every message its type', async () => {
    const logger = spyOnLogger();
    const { service, mailer } = build();
    await sendAll(service);
    expectNoneLogged(logger.loggedText(), PERSONAL);
    expect(mailer.sent.map((mail) => mail.type)).toEqual([
      'verification',
      'password-recovery',
      'support-confirmation',
      'support-notice',
      'reminder',
      'payment-failed',
      'import-alert',
    ]);
    // No caller offers an unsubscribe link yet, and none chooses a Message-ID.
    for (const mail of mailer.sent) {
      expect(mail.unsubscribeUrl).toBeUndefined();
      expect(mail).not.toHaveProperty('messageId');
    }
  });

  it('SPEC-008 BR-008-33: answers the sender’s message id for account e-mails and reminders', async () => {
    const { service, mailer } = build();
    mailer.receipt = { messageId: 'mensagem-ficticia-1' };

    await expect(service.sendVerificationEmail(EMAIL, TOKEN, NAME)).resolves.toEqual(
      mailer.receipt,
    );
    await expect(service.sendPasswordResetEmail(EMAIL, TOKEN, NAME, true)).resolves.toEqual(
      mailer.receipt,
    );
    await expect(service.sendReminderEmail(EMAIL, reminder)).resolves.toEqual(mailer.receipt);
  });

  it('passes a failed send on to the caller and logs nothing of it', async () => {
    const logger = spyOnLogger();
    const { service, mailer } = build();
    mailer.failures.push(new Error(`Invalid recipient ${EMAIL}`));

    await expect(service.sendReminderEmail(EMAIL, reminder)).rejects.toThrow();
    expect(logger.loggedText()).not.toContain(EMAIL);
  });

  it('SPEC-012 BR-012-20: the payment-failed email links to the plan page, greets by name (escaped) and goes to the member', async () => {
    const { service, mailer } = build();

    await service.sendPaymentFailedEmail(EMAIL, '<b>Fulana</b>', true);
    await service.sendPaymentFailedEmail(EMAIL, undefined, true);

    const [named, anonymous] = mailer.sent;
    expect(named).toMatchObject({ to: EMAIL, subject: expect.stringContaining('pagamento') });
    expect(named?.html).toContain('http://localhost:3001/office/plan');
    expect(named?.html).toContain('&lt;b&gt;Fulana&lt;/b&gt;');
    expect(named?.html).not.toContain('<b>Fulana</b>');
    expect(anonymous?.html).toContain('>Olá.</p>');
    expect(anonymous?.html).not.toContain('undefined');
    expect(anonymous?.text).not.toContain('undefined');
  });

  it('SPEC-004 BR-004-29, SPEC-008 BR-008-34: the import alert reaches the admin in both parts, escaped', async () => {
    const { service, mailer } = build();

    await service.sendImportAlertEmail(EMAIL, alert);

    const [mail] = mailer.sent;
    expect(mail).toMatchObject({
      to: EMAIL,
      subject: 'Importação da Caixa: falhou em 23/11/2026 - Farol dos Leilões',
    });
    expect(mail?.text).toContain('Dia (horário de Brasília): 23/11/2026\nResultado: Falhou\n');
    expect(mail?.text).toContain('LIST_BLOCKED, HTTP_403, <script>');
    expect(mail?.html).toContain('23/11/2026');
    expect(mail?.html).toContain('LIST_BLOCKED, HTTP_403, &lt;script&gt;');
    expect(mail?.html).not.toContain('<script>');
  });

  it('SPEC-004 BR-004-29: an alert with no codes shows a dash, and a failed send leaves no address in the log', async () => {
    const logger = spyOnLogger();
    const { service, mailer } = build();

    await service.sendImportAlertEmail(EMAIL, { ...alert, codes: [] });
    mailer.failures.push(new Error(`Invalid recipient ${EMAIL}`));
    await expect(service.sendImportAlertEmail(EMAIL, alert)).rejects.toThrow();

    expect(mailer.sent[0]?.html).toContain('>-</td>');
    expect(mailer.sent[0]?.text).toContain('\n-\n');
    expectNoneLogged(logger.loggedText(), PERSONAL);
  });
});
