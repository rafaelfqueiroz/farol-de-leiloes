// SPEC-008 (#8), AR-10: the SMTP adapter of the Mailer port, talking real SMTP to a server on the
// loopback interface (TS-07), over STARTTLS with the server's certificate trusted for this process
// (SC-17). Time is a fake clock: nothing waits. Fake values only (TS-27).
import { type AddressInfo, createServer } from 'node:net';
import * as nodemailer from 'nodemailer';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Sleeper } from '../common/clock/sleeper.js';
import { FakeClock } from '../../test/fakes/fake-clock.js';
import { InstantSleeper } from '../../test/fakes/instant-sleeper.js';
import { startFakeSmtpServer, type FakeSmtpServer } from '../../test/support/fake-smtp-server.js';
import { expectNoneLogged, spyOnLogger } from '../../test/support/logger-spy.js';
import { trustCertificate } from '../../test/support/test-certificate.js';
import { testConfigService } from '../../test/support/test-env.js';
import { classifySmtpFailure } from './domain/smtp-outcome.js';
import {
  type MailError,
  type MailMessage,
  PermanentMailError,
  TemporaryMailError,
} from './mailer.js';
import { SMTP_TIMEOUTS, SmtpMailer, smtpTransportOptions } from './smtp-mailer.js';

const ADDRESS = 'fulana.ficticia@example.test';
const RATE = '454 Throttling failure: Maximum sending rate exceeded.';
const QUOTA = '454 Throttling failure: Daily message quota exceeded.';
const message: MailMessage = {
  type: 'reminder',
  to: ADDRESS,
  subject: 'Assunto ficticio',
  html: '<p>ola</p>',
};

describe('SmtpMailer over SMTP', () => {
  let server: FakeSmtpServer;
  const clock = new FakeClock();
  let sleeper: InstantSleeper;

  const mailer = (env: Record<string, string> = {}) => {
    sleeper = new InstantSleeper(clock);
    return new SmtpMailer(
      testConfigService({ SMTP_HOST: '127.0.0.1', SMTP_PORT: String(server.port), ...env }),
      clock,
      sleeper,
    );
  };
  const last = () => server.received[server.received.length - 1];
  let distrust: () => void;

  beforeAll(async () => {
    server = await startFakeSmtpServer();
    distrust = trustCertificate(server.certificate);
  });
  afterEach(() => {
    server.received.length = 0;
    server.dataReplies.length = 0;
    server.rcptReply = undefined;
    server.afterData = undefined;
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    distrust();
    await server.close();
  });

  it('sends from EMAIL_FROM and answers with the id the server gave the message', async () => {
    server.dataReplies.push('250 Ok 0100019abcdef-fake-000000');

    const receipt = await mailer().send({ ...message, text: 'ola' });

    expect(receipt).toEqual({ messageId: '0100019abcdef-fake-000000' });
    expect(last()?.from).toBe('noreply@example.test');
    expect(last()?.to).toEqual([ADDRESS]);
    expect(last()?.data).toContain('Subject: Assunto ficticio');
    expect(last()?.data).toContain('<p>ola</p>');
  });

  it('SPEC-008: a message with no html is sent as plain text only', async () => {
    await mailer().send({
      type: 'digest',
      to: ADDRESS,
      subject: 'Assunto ficticio',
      text: 'somente texto',
    });

    const data = last()?.data ?? '';
    expect(data).toContain('Content-Type: text/plain');
    expect(data).toContain('somente texto');
    expect(data.toLowerCase()).not.toContain('text/html');
  });

  it('answers no id when the reply carries none it can read', async () => {
    server.dataReplies.push('250 2.0.0 Ok: queued as 4F9D2');

    expect(await mailer().send(message)).toEqual({});
  });

  it('sets no provider or unsubscribe header by default, and no Message-ID of its own choosing', async () => {
    await mailer().send(message);

    const data = last()?.data.toLowerCase() ?? '';
    expect(data).not.toContain('x-ses-');
    expect(data).not.toContain('list-unsubscribe');
    expect(data).not.toContain('reply-to');
  });

  it('with a configuration set, names it and tags the message with its type only', async () => {
    await mailer({ MAIL_CONFIGURATION_SET: 'farol-tests_1' }).send(message);

    const headers = (last()?.data.split('\r\n\r\n')[0] ?? '').toLowerCase();
    expect(headers).toContain('x-ses-configuration-set: farol-tests_1');
    expect(headers).toContain('x-ses-message-tags: type=reminder');
    expect(headers.match(/x-ses-message-tags:.*/)?.[0]).not.toContain('@');
  });

  // SPEC-008 BR-008-12, RFC 8058: the two headers travel together.
  it('sets Reply-To and, when a caller gives one, List-Unsubscribe with one-click', async () => {
    await mailer().send({
      ...message,
      replyTo: 'equipe.ficticia@example.test',
      unsubscribeUrl: 'https://app.example.test/api/unsubscribe/token',
    });

    const data = last()?.data ?? '';
    expect(data).toContain('Reply-To: equipe.ficticia@example.test');
    expect(data).toContain('List-Unsubscribe: <https://app.example.test/api/unsubscribe/token>');
    expect(data).toContain('List-Unsubscribe-Post: List-Unsubscribe=One-Click');
  });

  it('sets neither header without an unsubscribe address, with a configuration set too', async () => {
    await mailer().send(message);
    await mailer({ MAIL_CONFIGURATION_SET: 'farol-tests_1' }).send(message);

    for (const { data } of server.received) expect(data).not.toContain('List-Unsubscribe');
  });

  it('keeps the SES headers beside the one-click one', async () => {
    await mailer({ MAIL_CONFIGURATION_SET: 'farol-tests_1' }).send({
      ...message,
      unsubscribeUrl: 'https://app.example.test/api/unsubscribe/token',
    });

    const headers = (last()?.data.split('\r\n\r\n')[0] ?? '').toLowerCase();
    expect(headers).toContain('x-ses-configuration-set: farol-tests_1');
    expect(headers).toContain('list-unsubscribe-post: list-unsubscribe=one-click');
  });

  it('tries a refusal for the sending rate again after a short wait', async () => {
    server.dataReplies.push(RATE, '250 Ok second-try');

    const receipt = await mailer().send(message);

    expect(receipt).toEqual({ messageId: 'second-try' });
    expect(server.received).toHaveLength(2);
    expect(sleeper.sleeps).toEqual([1_000]);
  });

  it('gives up on the rate refusal after two retries, as a temporary failure', async () => {
    server.dataReplies.push(RATE, RATE, RATE);

    const failure = await mailer()
      .send(message)
      .catch((error: unknown) => error as MailError);

    expect(failure).toBeInstanceOf(TemporaryMailError);
    expect((failure as MailError).code).toBe('MAIL_RATE_LIMITED');
    expect(server.received).toHaveLength(3);
    expect(sleeper.sleeps).toEqual([1_000, 2_000]);
  });

  it('never retries a daily-quota refusal', async () => {
    server.dataReplies.push(QUOTA);

    await expect(mailer().send(message)).rejects.toMatchObject({
      name: 'TemporaryMailError',
      code: 'MAIL_DAILY_QUOTA',
    });
    expect(server.received).toHaveLength(1);
  });

  it('SC-15: a refused recipient is a permanent failure carrying a code and nothing the server said', async () => {
    const logger = spyOnLogger();
    server.rcptReply = `550 5.1.1 ${ADDRESS} unknown`;

    const failure = await mailer()
      .send(message)
      .catch((error: unknown) => error as MailError);

    expect(failure).toBeInstanceOf(PermanentMailError);
    const { name, code, message: text, stack, ...rest } = failure as MailError;
    expect({ name, code }).toEqual({ name: 'PermanentMailError', code: 'EENVELOPE' });
    expect(`${text} ${stack} ${JSON.stringify(rest)}`).not.toContain(ADDRESS);
    expect(Object.keys(failure as MailError)).not.toContain('cause');
    expect('cause' in (failure as MailError)).toBe(false);
    expectNoneLogged(logger.loggedText(), [ADDRESS]);
  });

  it('reports a server that cannot be reached as a temporary failure, without retrying', async () => {
    const closed = await startFakeSmtpServer();
    await closed.close();

    await expect(mailer({ SMTP_PORT: String(closed.port) }).send(message)).rejects.toBeInstanceOf(
      TemporaryMailError,
    );
    expect(sleeper.sleeps).toEqual([]);
  });

  // BR-011-39: an e-mail that may have been accepted counts for a limit of e-mails; one that surely was
  // not does not.
  describe('says whether the failure proves that the message was not accepted', () => {
    const failureOf = (sending: Promise<unknown>) =>
      sending.then(
        () => 'sent',
        (error: unknown) => error as MailError,
      );

    it.each([
      ['a refused recipient', () => (server.rcptReply = '550 5.1.1 unknown'), 'EENVELOPE'],
      ['a refused message', () => server.dataReplies.push('554 refused'), 'EMESSAGE'],
      [
        'a rate refusal that stays',
        () => server.dataReplies.push(RATE, RATE, RATE),
        'MAIL_RATE_LIMITED',
      ],
    ])('%s does', async (_what, arrange, code) => {
      arrange();

      expect(await failureOf(mailer().send(message))).toMatchObject({ code, notAccepted: true });
    });

    it('a refused connection does', async () => {
      const closed = await startFakeSmtpServer();
      await closed.close();
      const sending = mailer({ SMTP_PORT: String(closed.port) }).send(message);

      expect(await failureOf(sending)).toMatchObject({ code: 'ESOCKET', notAccepted: true });
    });

    it('a message that never got its turn does', async () => {
      const limited = mailer({ MAIL_MAX_PER_SECOND: '1' });
      const failures = await Promise.all(
        Array.from({ length: 7 }, () => failureOf(limited.send(message))),
      );

      expect(failures.filter((failure) => failure !== 'sent')).toMatchObject([
        { code: 'MAIL_WAIT_EXCEEDED', notAccepted: true },
      ]);
    });

    it('a server that takes the message and hangs up does not', async () => {
      server.afterData = 'hang-up';

      expect(await failureOf(mailer().send(message))).toMatchObject({ notAccepted: false });
      expect(server.received).toHaveLength(1);
    });

    it('nor does a hang-up after a refusal for the rate: the last try is the one that counts', async () => {
      server.dataReplies.push(RATE);
      const sending = mailer();
      sleeper.sleep = () => {
        server.afterData = 'hang-up';
        return Promise.resolve();
      };

      expect(await failureOf(sending.send(message))).toMatchObject({ notAccepted: false });
      expect(server.received).toHaveLength(2);
    });

    // The adapter's own timeouts are many seconds, so these ask the library, with short ones.
    const timeoutOf = (over: { port: number; greetingTimeout?: number; socketTimeout?: number }) =>
      nodemailer
        .createTransport({
          ...smtpTransportOptions({
            host: '127.0.0.1',
            port: over.port,
            secure: false,
            user: 'u',
            pass: 'p',
          }),
          ...over,
        })
        .sendMail({ from: 'noreply@example.test', to: ADDRESS, text: 'ola' })
        .then(
          () => 'sent',
          (error: unknown) => classifySmtpFailure(error),
        );

    it('a timeout tells which: before the greeting it does, after the message it does not', async () => {
      const mute = createServer();
      await new Promise<void>((resolve) => mute.listen(0, '127.0.0.1', resolve));
      const { port } = mute.address() as AddressInfo;
      expect(await timeoutOf({ port, greetingTimeout: 100 })).toMatchObject({
        code: 'ETIMEDOUT',
        notAccepted: true,
      });
      await new Promise((resolve) => mute.close(resolve));

      server.afterData = 'silence';
      expect(await timeoutOf({ port: server.port, socketTimeout: 300 })).toMatchObject({
        code: 'ETIMEDOUT',
        notAccepted: false,
      });
      expect(server.received).toHaveLength(1);
    });
  });

  it('with a rate set, fails a send that would wait past the bound, with the temporary class', async () => {
    const limited = mailer({ MAIL_MAX_PER_SECOND: '1' });

    const outcomes = await Promise.all(
      Array.from({ length: 7 }, () =>
        limited.send(message).then(
          () => 'sent',
          (error: unknown) => (error as MailError).code,
        ),
      ),
    );

    // Slots at 0, 1, 2, 3, 4 and 5 s; the seventh would go out at 6 s.
    expect(outcomes.filter((outcome) => outcome === 'sent')).toHaveLength(6);
    expect(outcomes.filter((outcome) => outcome === 'MAIL_WAIT_EXCEEDED')).toHaveLength(1);
    expect(server.received).toHaveLength(6);
  });
});

describe('SmtpMailer under a send rate, and what it logs', () => {
  let server: FakeSmtpServer;

  const mailerWith = (clock: FakeClock, sleeper: Sleeper) =>
    new SmtpMailer(
      testConfigService({
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: String(server.port),
        MAIL_MAX_PER_SECOND: '1',
      }),
      clock,
      sleeper,
    );
  const instant = () => {
    const clock = new FakeClock();
    return mailerWith(clock, new InstantSleeper(clock));
  };
  const outcomeOf = (sending: Promise<unknown>) =>
    sending.then(
      () => 'sent',
      (error: unknown) => (error as MailError).code,
    );
  let distrust: () => void;

  beforeAll(async () => {
    server = await startFakeSmtpServer();
    distrust = trustCertificate(server.certificate);
  });
  afterEach(() => {
    server.received.length = 0;
    server.dataReplies.length = 0;
    server.rcptReply = undefined;
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    distrust();
    await server.close();
  });

  it('sends an account e-mail ahead of the batch ones already waiting', async () => {
    const mailer = instant();
    const batch = Array.from({ length: 7 }, () => outcomeOf(mailer.send(message)));
    const account = outcomeOf(mailer.send({ ...message, type: 'verification' }));

    await expect(account).resolves.toBe('sent');
    await Promise.all(batch);
  });

  it('reports the refusal, not the wait, when the rate refusal cannot be tried again in time', async () => {
    const clock = new FakeClock();
    // The pause before the retry ends past the send's deadline.
    const late = new (class extends Sleeper {
      sleep(): Promise<void> {
        clock.advance(6_000);
        return Promise.resolve();
      }
    })();
    server.dataReplies.push(RATE);

    await expect(mailerWith(clock, late).send(message)).rejects.toMatchObject({
      name: 'TemporaryMailError',
      code: 'MAIL_RATE_LIMITED',
    });
    expect(server.received).toHaveLength(1);
  });

  describe('SC-15: one line for a failed send, with the message type and the code only', () => {
    it.each([
      [
        'a refused recipient',
        () => (server.rcptReply = `550 5.1.1 ${ADDRESS} unknown`),
        'EENVELOPE',
      ],
      [
        'a rate refusal that stays',
        () => server.dataReplies.push(RATE, RATE, RATE),
        'MAIL_RATE_LIMITED',
      ],
      ['a daily-quota refusal', () => server.dataReplies.push(QUOTA), 'MAIL_DAILY_QUOTA'],
    ])('%s', async (_what, arrange, code) => {
      const mailer = instant();
      const logger = spyOnLogger();
      arrange();

      await expect(mailer.send(message)).rejects.toMatchObject({ code });

      expect(logger.loggedText()).toBe(`E-mail not sent (reminder): ${code}`);
    });

    it('a send that waited past the bound', async () => {
      const mailer = instant();
      const first = Array.from({ length: 6 }, () => outcomeOf(mailer.send(message)));
      const logger = spyOnLogger();

      await expect(mailer.send(message)).rejects.toMatchObject({ code: 'MAIL_WAIT_EXCEEDED' });
      await Promise.all(first);

      expect(logger.loggedText()).toBe('E-mail not sent (reminder): MAIL_WAIT_EXCEEDED');
    });

    it('nothing for a send that was accepted', async () => {
      const mailer = instant();
      const logger = spyOnLogger();

      await mailer.send(message);

      expect(logger.loggedText()).toBe('');
    });
  });
});

describe('SmtpMailer without an SMTP account (development)', () => {
  const configWithout = {
    get: () => undefined,
  } as unknown as ReturnType<typeof testConfigService>;

  it('says it is not configured and refuses to send', async () => {
    const clock = new FakeClock();
    const mailer = new SmtpMailer(configWithout, clock, new InstantSleeper(clock));

    expect(mailer.configured).toBe(false);
    await expect(mailer.send(message)).rejects.toMatchObject({
      code: 'MAIL_NOT_CONFIGURED',
      notAccepted: true,
    });
  });
});

describe('the SMTP transport is bounded (review of #186, finding 1)', () => {
  it('has timeouts well inside the 2-minute claim lease, unlike nodemailer’s defaults', () => {
    expect(SMTP_TIMEOUTS).toEqual({
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });
  });

  it('builds the transport options of the configured account with those timeouts', () => {
    expect(
      smtpTransportOptions({
        host: 'smtp.example.test',
        port: 587,
        secure: false,
        user: 'u',
        pass: 'p',
      }),
    ).toEqual({
      host: 'smtp.example.test',
      port: 587,
      secure: false,
      auth: { user: 'u', pass: 'p' },
      requireTLS: true,
      tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });
  });
});
