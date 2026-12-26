// SPEC-008 BR-008-12, BR-008-37, part L (#8): the reminder e-mail's links that stop it. With a link
// for the account, the footer names the page and the message names the one-click address
// (List-Unsubscribe); without one, neither, and the reminder still goes. SC-15: no token, no address
// and no note reaches a log. Fake values only (TS-27).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeMailer } from '../../test/fakes/fake-mailer.js';
import { expectNoneLogged, spyOnLogger } from '../../test/support/logger-spy.js';
import { testConfigService } from '../../test/support/test-env.js';
import { EmailService, type ReminderEmailInput } from './email.service.js';

const ADDRESS = 'fulana.ficticia@example.test';
const SITE = 'http://localhost:3001';
const TOKEN = 'exemplo-de-token-ficticio';
const UNSUBSCRIBE = {
  headerUrl: `${SITE}/api/unsubscribe/${TOKEN}`,
  pageUrl: `${SITE}/avisos/cancelar#${TOKEN}`,
};
const PHRASE = 'Não quero mais receber lembretes por e-mail';

const reminder: ReminderEmailInput = {
  userName: 'Fulana Ficticia',
  addressConfirmed: true,
  property: { code: 'A-1' },
  round: null,
  description: 'anotacao-ficticia',
  sendAt: new Date('2026-12-15T13:00:00Z'),
};

function build() {
  const mailer = new FakeMailer();
  return { mailer, service: new EmailService(testConfigService(), mailer) };
}

afterEach(() => vi.restoreAllMocks());

describe('the unsubscribe link of the reminder e-mail', () => {
  it('BR-008-12: is the footer’s page link and the message’s one-click address', async () => {
    const { mailer, service } = build();

    await service.sendReminderEmail(ADDRESS, { ...reminder, unsubscribe: UNSUBSCRIBE });

    const [mail] = mailer.sent;
    expect(mail?.unsubscribeUrl).toBe(UNSUBSCRIBE.headerUrl);
    expect(mail?.text).toContain(`\n${PHRASE}: ${UNSUBSCRIBE.pageUrl}\n`);
    expect(mail?.html).toContain(`href="${UNSUBSCRIBE.pageUrl}"`);
    expect(mail?.html).toContain(`>${PHRASE}</a>`);
    // The one-click address is for the mail program: the body never names it.
    expect(`${mail?.html}${mail?.text}`).not.toContain('/api/unsubscribe/');
  });

  it('without a link there is no line and no header, and the reminder still goes', async () => {
    const { mailer, service } = build();

    await service.sendReminderEmail(ADDRESS, reminder);

    const [mail] = mailer.sent;
    expect(mail).not.toHaveProperty('unsubscribeUrl');
    expect(`${mail?.html}${mail?.text}`).not.toMatch(/Não quero mais|avisos\/cancelar/);
    expect(mail?.text).toContain(`Ajustar preferências: ${SITE}/profile/notifications\n`);
  });

  it('refuses a link to anywhere but the site, and sends nothing', async () => {
    const { mailer, service } = build();

    await expect(
      service.sendReminderEmail(ADDRESS, {
        ...reminder,
        unsubscribe: { ...UNSUBSCRIBE, pageUrl: 'https://phishing.example.test/#t' },
      }),
    ).rejects.toThrow('not a page of the site');
    expect(mailer.sent).toEqual([]);
  });

  it('SC-15: keeps the token out of the log, sent or failed', async () => {
    const logger = spyOnLogger();
    const { mailer, service } = build();
    const input = { ...reminder, unsubscribe: UNSUBSCRIBE };

    await service.sendReminderEmail(ADDRESS, input);
    mailer.failures.push(new Error('refused'));
    await expect(service.sendReminderEmail(ADDRESS, input)).rejects.toThrow();
    mailer.configured = false;
    await service.sendReminderEmail(ADDRESS, input);

    expect(logger.loggedText()).toContain('Reminder email simulated');
    expectNoneLogged(logger.loggedText(), [TOKEN, ADDRESS, 'anotacao-ficticia', 'Fulana']);
  });
});
