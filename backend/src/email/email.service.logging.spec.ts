// SC-15 / AR-46: EmailService logs no address, name, token URL or support text, in the development
// simulation (no SMTP) in every environment or when mail is sent. Fake values only (TS-27).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EmailService } from './email.service.js';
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
const reminder = {
  userName: NAME,
  auctionTitle: 'Casa ficticia',
  auctionCode: 'A-1',
  auctionCity: 'Natal',
  auctionState: 'RN',
  description: TEXT,
  scheduledAt: new Date('2026-01-26T13:00:00.000Z'),
} as unknown as Parameters<EmailService['sendReminderEmail']>[1];

const alert = {
  date: '23/11/2026',
  outcomeLabel: 'Falhou',
  reasonText: 'O Caixa bloqueou o acesso <script>',
  codes: ['LIST_BLOCKED', 'HTTP_403'],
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
  await service.sendPasswordResetEmail(EMAIL, TOKEN, NAME);
  await service.sendSupportConfirmationEmail({
    to: EMAIL,
    requestId: '64b7f00000000000000a0001',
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
  await service.sendPaymentFailedEmail(EMAIL, NAME);
  await service.sendImportAlertEmail(EMAIL, alert);
}

describe('EmailService logging', () => {
  it.each(['development', 'test', 'production'])(
    'SC-15 / SC-16: logs no personal data or token links in %s without SMTP',
    async (env) => {
      const logger = spyOnLogger();
      const service = new EmailService(configWith(env));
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

  it('logs no personal data when mail is sent', async () => {
    const logger = spyOnLogger();
    const service = new EmailService(testConfigService());
    (service as unknown as { transporter: unknown }).transporter = {
      sendMail: vi.fn().mockResolvedValue({}),
    };
    await sendAll(service);
    expectNoneLogged(logger.loggedText(), PERSONAL);
  });

  it('logs nothing from an SMTP failure that quotes the recipient', async () => {
    const logger = spyOnLogger();
    const service = new EmailService(testConfigService());
    (service as unknown as { transporter: unknown }).transporter = {
      sendMail: vi.fn().mockRejectedValue(new Error(`Invalid recipient ${EMAIL}`)),
    };
    await expect(service.sendReminderEmail(EMAIL, reminder)).rejects.toThrow();
    expect(logger.loggedText()).not.toContain(EMAIL);
  });

  it('SPEC-012 BR-012-20: the payment-failed email links to the plan page, greets by name (escaped) and goes to the member', async () => {
    const sendMail = vi.fn().mockResolvedValue({});
    const service = new EmailService(testConfigService());
    (service as unknown as { transporter: unknown }).transporter = { sendMail };

    await service.sendPaymentFailedEmail(EMAIL, '<b>Fulana</b>');
    await service.sendPaymentFailedEmail(EMAIL);

    const [named, anonymous] = sendMail.mock.calls.map((call) => call[0] as Record<string, string>);
    expect(named).toMatchObject({ to: EMAIL, subject: expect.stringContaining('pagamento') });
    expect(named?.html).toContain('http://localhost:3001/office/plan');
    expect(named?.html).toContain('&lt;b&gt;Fulana&lt;/b&gt;');
    expect(named?.html).not.toContain('<b>Fulana</b>');
    expect(anonymous?.html).toContain('Olá!');
    expect(anonymous?.html).not.toContain('undefined');
  });

  it('SPEC-004 BR-004-29: the import alert carries the day, outcome, reason text and codes, escaped, to the admin', async () => {
    const sendMail = vi.fn().mockResolvedValue({});
    const service = new EmailService(testConfigService());
    (service as unknown as { transporter: unknown }).transporter = { sendMail };

    await service.sendImportAlertEmail(EMAIL, alert);

    const [mail] = sendMail.mock.calls.map((call) => call[0] as Record<string, string>);
    expect(mail).toMatchObject({
      to: EMAIL,
      subject: 'Importação do Caixa: falhou em 23/11/2026 - Farol dos Leilões',
    });
    expect(mail?.html).toContain('23/11/2026');
    expect(mail?.html).toContain('LIST_BLOCKED, HTTP_403');
    expect(mail?.html).toContain('&lt;script&gt;');
    expect(mail?.html).not.toContain('<script>');
  });

  it('SPEC-004 BR-004-29: an alert with no codes shows a dash, and an SMTP failure leaves no address in the log', async () => {
    const logger = spyOnLogger();
    const sendMail = vi
      .fn()
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error(`Invalid recipient ${EMAIL}`));
    const service = new EmailService(testConfigService());
    (service as unknown as { transporter: unknown }).transporter = { sendMail };

    await service.sendImportAlertEmail(EMAIL, { ...alert, codes: [] });
    await expect(service.sendImportAlertEmail(EMAIL, alert)).rejects.toThrow();

    expect((sendMail.mock.calls[0]?.[0] as { html: string }).html).toContain(
      '<p class="codes">-</p>',
    );
    expectNoneLogged(logger.loggedText(), PERSONAL);
  });
});
