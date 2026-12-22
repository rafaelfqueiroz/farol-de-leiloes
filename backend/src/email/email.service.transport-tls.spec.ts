// The mail transport requires TLS: implicit TLS with SMTP_SECURE, STARTTLS otherwise. The behaviour
// is shown against a local in-process server on the loopback interface that speaks plain SMTP and
// offers no STARTTLS (TS-01, TS-07: nothing reaches a mail provider). Fake values only (TS-27).
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import * as nodemailer from 'nodemailer';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { smtpTransportOptions } from './email.service.js';

const ACCOUNT = { user: 'test-smtp-user', pass: 'test-smtp-pass' };

/** What the server answers, per command; it would accept a whole message without TLS. */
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

describe('the mail transport requires TLS', () => {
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
    let server: Server;
    let port: number;
    /** The first word of each line the client sent. */
    let commands: string[];
    let sessionClosed: Promise<void>;
    const sockets = new Set<Socket>();

    beforeEach(async () => {
      commands = [];
      let closed: () => void;
      sessionClosed = new Promise((resolve) => (closed = resolve));
      server = createServer((socket) => {
        sockets.add(socket);
        socket.on('close', () => closed());
        socket.on('error', () => socket.destroy());
        let pending = '';
        let inMessage = false;
        socket.on('data', (chunk) => {
          pending += chunk.toString('latin1');
          const lines = pending.split('\r\n');
          pending = lines.pop() ?? '';
          for (const line of lines) {
            if (inMessage && line !== '.') continue;
            const command = line.split(' ')[0]?.toUpperCase() ?? '';
            commands.push(command);
            inMessage = command === 'DATA';
            socket.write(`${REPLIES[command] ?? '502 unknown'}\r\n`);
          }
        });
        socket.write('220 localhost ESMTP\r\n');
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      port = (server.address() as AddressInfo).port;
    });

    afterEach(async () => {
      for (const socket of sockets) socket.destroy();
      sockets.clear();
      await new Promise((resolve) => server.close(resolve));
    });

    function send(secure: boolean) {
      const transport = nodemailer.createTransport(
        smtpTransportOptions({ host: '127.0.0.1', port, secure, ...ACCOUNT }),
      );
      return transport.sendMail({
        from: 'noreply@example.test',
        to: 'fulana.ficticia@example.test',
        subject: 'Assunto',
        text: 'Mensagem',
      });
    }

    it('with STARTTLS, fails without authenticating or sending', async () => {
      await expect(send(false)).rejects.toMatchObject({ code: 'ETLS' });
      await sessionClosed;

      expect(commands).toContain('STARTTLS');
      expect(commands).not.toContain('AUTH');
      expect(commands).not.toContain('MAIL');
    });

    it('with implicit TLS, fails without authenticating or sending', async () => {
      await expect(send(true)).rejects.toThrow();
      await sessionClosed;

      expect(commands).not.toContain('AUTH');
      expect(commands).not.toContain('MAIL');
    });
  });
});
