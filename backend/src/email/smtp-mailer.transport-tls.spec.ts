// The mail transport requires TLS: implicit TLS with SMTP_SECURE, STARTTLS otherwise, with the
// certificate verified. The behaviour is shown against local in-process servers on the loopback
// interface (TS-01, TS-07: nothing reaches a mail provider). Fake values only (TS-27); the
// certificate is generated at run time (test/support/test-certificate.ts).
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { createServer as createTlsServer, TLSSocket } from 'node:tls';
import * as nodemailer from 'nodemailer';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../test/fakes/fake-clock.js';
import { InstantSleeper } from '../../test/fakes/instant-sleeper.js';
import { spyOnLogger } from '../../test/support/logger-spy.js';
import { type Certificate, selfSignedCertificate } from '../../test/support/test-certificate.js';
import { testConfigService } from '../../test/support/test-env.js';
import type { MailMessage } from './mailer.js';
import { SmtpMailer, smtpTransportOptions } from './smtp-mailer.js';

const ACCOUNT = { user: 'test-smtp-user', pass: 'test-smtp-pass' };

/** What a server answers, per command; it accepts a whole message once asked to. */
const REPLIES: Record<string, string> = {
  EHLO: '250-localhost\r\n250 AUTH PLAIN LOGIN',
  STARTTLS: '502 5.5.1 command not implemented',
  AUTH: '235 2.7.0 accepted',
  MAIL: '250 ok',
  RCPT: '250 ok',
  DATA: '354 go ahead',
  '.': '250 queued',
  QUIT: '221 bye',
};

/**
 * `plain` offers no STARTTLS; `starttls` offers it and upgrades with the certificate; `implicit`
 * speaks TLS from the first byte.
 */
type ServerKind =
  | { type: 'plain' }
  | { type: 'starttls'; certificate: Certificate }
  | { type: 'implicit'; certificate: Certificate };

interface SmtpServer {
  port: number;
  /** The first word of each line the client sent. */
  commands: string[];
  sessionClosed: Promise<void>;
  close: () => Promise<void>;
}

async function startSmtpServer(kind: ServerKind): Promise<SmtpServer> {
  const commands: string[] = [];
  const sockets = new Set<Socket>();
  let closed: () => void;
  const sessionClosed = new Promise<void>((resolve) => (closed = resolve));

  function track(socket: Socket): void {
    sockets.add(socket);
    socket.on('close', () => closed());
    socket.on('error', () => socket.destroy());
  }

  function converse(socket: Socket, encrypted: boolean): void {
    let pending = '';
    let inMessage = false;
    const onData = (chunk: Buffer) => {
      pending += chunk.toString('latin1');
      const lines = pending.split('\r\n');
      pending = lines.pop() ?? '';
      for (const line of lines) {
        if (inMessage && line !== '.') continue;
        const command = line.split(' ')[0]?.toUpperCase() ?? '';
        commands.push(command);
        inMessage = command === 'DATA';
        if (kind.type === 'starttls' && !encrypted) {
          if (command === 'STARTTLS') {
            socket.off('data', onData);
            socket.write('220 go ahead\r\n');
            const upgraded = new TLSSocket(socket, { isServer: true, ...kind.certificate });
            track(upgraded);
            converse(upgraded, true);
            return;
          }
          if (command === 'EHLO') {
            socket.write('250-localhost\r\n250 STARTTLS\r\n');
            continue;
          }
        }
        socket.write(`${REPLIES[command] ?? '502 unknown'}\r\n`);
      }
    };
    socket.on('data', onData);
  }

  function greet(socket: Socket, encrypted: boolean): void {
    converse(socket, encrypted);
    socket.write('220 localhost ESMTP\r\n');
  }

  const server: Server =
    kind.type === 'implicit'
      ? createTlsServer(kind.certificate, (socket) => greet(socket, true))
      : createServer((socket) => greet(socket, false));
  server.on('connection', track);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  return {
    port: (server.address() as AddressInfo).port,
    commands,
    sessionClosed,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

/** Sends over a bare transport with the adapter's options; `trustedCa` adds only the certificate to trust. */
function send(port: number, secure: boolean, trustedCa?: Buffer) {
  const options = smtpTransportOptions({ host: '127.0.0.1', port, secure, ...ACCOUNT });
  const transport = nodemailer.createTransport({
    ...options,
    tls: { ...options.tls, ...(trustedCa && { ca: trustedCa }) },
  });
  return transport.sendMail({
    from: 'noreply@example.test',
    to: 'fulana.ficticia@example.test',
    subject: 'Assunto',
    text: 'Mensagem',
  });
}

/** Sends through the adapter itself, configured as the app configures it. */
function sendWithAdapter(port: number, secure: boolean) {
  const clock = new FakeClock();
  const mailer = new SmtpMailer(
    testConfigService({
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String(port),
      SMTP_SECURE: String(secure),
    }),
    clock,
    new InstantSleeper(clock),
  );
  const message: MailMessage = {
    type: 'reminder',
    to: 'fulana.ficticia@example.test',
    subject: 'Assunto',
    html: '<p>Mensagem</p>',
  };
  return mailer.send(message);
}

describe('the mail transport requires TLS', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([false, true])('asks for it in its options (SMTP_SECURE=%s)', (secure) => {
    const options = smtpTransportOptions({
      host: 'smtp.example.test',
      port: 587,
      secure,
      ...ACCOUNT,
    });

    expect(options).toMatchObject({
      secure,
      requireTLS: true,
      tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    });
  });

  describe('against a server without TLS', () => {
    let server: SmtpServer;

    beforeEach(async () => {
      server = await startSmtpServer({ type: 'plain' });
    });

    afterEach(() => server.close());

    it('with STARTTLS, fails without authenticating or sending', async () => {
      await expect(send(server.port, false)).rejects.toMatchObject({ code: 'ETLS' });
      await server.sessionClosed;

      expect(server.commands).toContain('STARTTLS');
      expect(server.commands).not.toContain('AUTH');
      expect(server.commands).not.toContain('MAIL');
    });

    it('the adapter refuses it too, and its log line names the code', async () => {
      const logger = spyOnLogger();

      await expect(sendWithAdapter(server.port, false)).rejects.toMatchObject({ code: 'ETLS' });
      await server.sessionClosed;

      expect(server.commands).not.toContain('AUTH');
      expect(server.commands).not.toContain('MAIL');
      expect(logger.loggedText()).toContain('E-mail not sent (reminder): ETLS');
    });

    it('with implicit TLS, speaks no plain SMTP and fails', async () => {
      await expect(send(server.port, true)).rejects.toMatchObject({ code: 'ESOCKET' });
      await server.sessionClosed;

      expect(server.commands).not.toContain('EHLO');
      expect(server.commands).not.toContain('STARTTLS');
      expect(server.commands).not.toContain('AUTH');
      expect(server.commands).not.toContain('MAIL');
    });
  });

  describe('against a server with a self-signed certificate', () => {
    const modes = [
      { mode: 'STARTTLS', type: 'starttls', secure: false, before: ['EHLO', 'STARTTLS'] },
      { mode: 'implicit TLS', type: 'implicit', secure: true, before: [] },
    ] as const;
    let certificate: Certificate;
    let server: SmtpServer | undefined;

    beforeAll(() => {
      certificate = selfSignedCertificate();
    });

    afterEach(() => server?.close());

    it.each(modes)(
      'with $mode, fails without authenticating or sending while it is not trusted',
      async ({ type, secure, before }) => {
        server = await startSmtpServer({ type, certificate });

        await expect(send(server.port, secure)).rejects.toMatchObject({
          code: 'ESOCKET',
          message: expect.stringMatching(/self.signed certificate/i),
        });
        await server.sessionClosed;

        // Nothing but what precedes the certificate check: no EHLO, AUTH or MAIL over TLS.
        expect(server.commands).toEqual(before);
      },
    );

    it.each(modes)(
      'with $mode, the adapter refuses it while it is not trusted',
      async ({ type, secure, before }) => {
        server = await startSmtpServer({ type, certificate });

        await expect(sendWithAdapter(server.port, secure)).rejects.toMatchObject({
          code: 'ESOCKET',
        });
        await server.sessionClosed;

        expect(server.commands).toEqual(before);
      },
    );

    it.each(modes)('with $mode, sends once it is trusted', async ({ type, secure }) => {
      server = await startSmtpServer({ type, certificate });

      await expect(send(server.port, secure, certificate.cert)).resolves.toMatchObject({
        response: '250 queued',
      });

      expect(server.commands).toEqual(expect.arrayContaining(['AUTH', 'MAIL', '.']));
    });
  });
});
