// SPEC-008 BR-008-27, BR-008-32 (#8): the digest goes out through the Mailer port as plain text, as a
// batch e-mail, and what the sender rejects with reaches the job. Fake values only (TS-27).
import { describe, expect, it } from 'vitest';
import { FakeMailer } from '../../test/fakes/fake-mailer.js';
import { testConfigService } from '../../test/support/test-env.js';
import { EmailService } from './email.service.js';
import { TemporaryMailError } from './mailer.js';

const ADDRESS = 'fulana.ficticia@example.test';
const message = {
  subject: 'Assunto ficticio',
  text: 'Texto ficticio',
  unsubscribeUrl: 'https://app.example.test/api/unsubscribe/token-ficticio',
};

describe('EmailService.sendDigestEmail', () => {
  const setup = () => {
    const mailer = new FakeMailer();
    return { mailer, email: new EmailService(testConfigService(), mailer) };
  };

  // BR-008-12: `unsubscribeUrl` becomes the one-click headers in the SMTP adapter.
  it('sends the text, no html and the unsubscribe address, and answers the sender’s receipt', async () => {
    const { mailer, email } = setup();
    mailer.receipt = { messageId: 'fake-1' };

    await expect(email.sendDigestEmail(ADDRESS, message)).resolves.toEqual({ messageId: 'fake-1' });
    const replyTo = testConfigService().get('SUPPORT_EMAIL', { infer: true });
    expect(mailer.sent).toEqual([{ type: 'digest', to: ADDRESS, replyTo, ...message }]);
    expect(mailer.sent[0]).not.toHaveProperty('html');
  });

  it('rejects with what the sender rejected with', async () => {
    const { mailer, email } = setup();
    mailer.failures.push(new TemporaryMailError('MAIL_DAILY_QUOTA'));

    await expect(email.sendDigestEmail(ADDRESS, message)).rejects.toMatchObject({
      code: 'MAIL_DAILY_QUOTA',
    });
  });

  it('without a mail server configured, simulates the send', async () => {
    const { mailer, email } = setup();
    mailer.configured = false;

    await expect(email.sendDigestEmail(ADDRESS, message)).resolves.toEqual({});
    expect(mailer.sent).toEqual([]);
  });
});
