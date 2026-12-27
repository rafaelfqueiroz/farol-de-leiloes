// TS-07: a small SMTP server on the loopback interface, so a spec can see what the adapter really
// says on the wire and how it reads the replies. It speaks only what nodemailer asks of it, and, as
// the mail transport requires TLS (SC-17), takes nothing before STARTTLS. A spec trusts its
// certificate with `trustCertificate`.
import { createServer, type Server, type Socket } from 'node:net';
import type { AddressInfo } from 'node:net';
import { TLSSocket } from 'node:tls';
import { type Certificate, selfSignedCertificate } from './test-certificate.js';

export interface ReceivedMail {
  readonly from: string;
  readonly to: readonly string[];
  /** The message as it came after DATA: headers and body. */
  readonly data: string;
}

export interface FakeSmtpServer {
  readonly port: number;
  /** The self-signed certificate it upgrades with. */
  readonly certificate: Certificate;
  /** Every message whose DATA ended, whatever the server then answered. */
  readonly received: ReceivedMail[];
  /** The reply to the end of DATA of the next messages, in order; default `250 Ok <id>`. */
  readonly dataReplies: string[];
  /** Set to end the conversation once a whole message has come: with no reply, or by hanging up. */
  afterData: 'silence' | 'hang-up' | undefined;
  /** Set to answer RCPT TO with this instead of accepting. */
  rcptReply: string | undefined;
  close(): Promise<void>;
}

export async function startFakeSmtpServer(): Promise<FakeSmtpServer> {
  const sockets = new Set<Socket>();
  const received: ReceivedMail[] = [];
  const dataReplies: string[] = [];
  let accepted = 0;

  const state: Pick<FakeSmtpServer, 'rcptReply' | 'afterData'> = {
    rcptReply: undefined,
    afterData: undefined,
  };
  const certificate = selfSignedCertificate();

  function converse(socket: Socket, encrypted: boolean): void {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => undefined);
    let buffer = '';
    let data: string | undefined;
    let from = '';
    let to: string[] = [];
    const reply = (line: string) => socket.write(`${line}\r\n`);

    const onData = (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      for (;;) {
        if (data !== undefined) {
          const end = buffer.indexOf('\r\n.\r\n');
          if (end === -1) return;
          data = buffer.slice(0, end);
          buffer = buffer.slice(end + 5);
          received.push({ from, to, data });
          data = undefined;
          if (state.afterData === 'hang-up') socket.destroy();
          if (state.afterData !== undefined) return;
          accepted += 1;
          reply(dataReplies.shift() ?? `250 Ok fake-message-${accepted}`);
          continue;
        }
        const newline = buffer.indexOf('\r\n');
        if (newline === -1) return;
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 2);
        const command = line.slice(0, 4).toUpperCase();
        if (!encrypted && command !== 'QUIT') {
          if (command === 'EHLO') reply('250-fake\r\n250 STARTTLS');
          else if (command === 'STAR') {
            socket.off('data', onData);
            reply('220 Ready to start TLS');
            converse(new TLSSocket(socket, { isServer: true, ...certificate }), true);
            return;
          } else reply('530 Must issue a STARTTLS command first');
        } else if (command === 'EHLO') reply('250-fake\r\n250 AUTH PLAIN');
        else if (command === 'AUTH') reply('235 Authentication successful');
        else if (command === 'MAIL') {
          from = /<([^>]*)>/.exec(line)?.[1] ?? '';
          to = [];
          reply('250 Ok');
        } else if (command === 'RCPT') {
          to.push(/<([^>]*)>/.exec(line)?.[1] ?? '');
          reply(state.rcptReply ?? '250 Ok');
        } else if (command === 'DATA') {
          data = '';
          reply('354 End data with <CR><LF>.<CR><LF>');
        } else if (command === 'QUIT') {
          reply('221 Bye');
          socket.end();
        } else reply('250 Ok');
      }
    };
    socket.on('data', onData);
  }

  const server: Server = createServer((socket) => {
    converse(socket, false);
    socket.write('220 fake ESMTP\r\n');
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  return {
    port: (server.address() as AddressInfo).port,
    certificate,
    received,
    dataReplies,
    get rcptReply() {
      return state.rcptReply;
    },
    set rcptReply(value: string | undefined) {
      state.rcptReply = value;
    },
    get afterData() {
      return state.afterData;
    },
    set afterData(value: FakeSmtpServer['afterData']) {
      state.afterData = value;
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
