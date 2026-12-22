// TS-07: a small SMTP server on the loopback interface, so a spec can see what the adapter really
// says on the wire and how it reads the replies. It speaks only what nodemailer asks of it.
import { createServer, type Server, type Socket } from 'node:net';
import type { AddressInfo } from 'node:net';

export interface ReceivedMail {
  readonly from: string;
  readonly to: readonly string[];
  /** The message as it came after DATA: headers and body. */
  readonly data: string;
}

export interface FakeSmtpServer {
  readonly port: number;
  /** Every message whose DATA ended, whatever the server then answered. */
  readonly received: ReceivedMail[];
  /** The reply to the end of DATA of the next messages, in order; default `250 Ok <id>`. */
  readonly dataReplies: string[];
  /** Set to answer RCPT TO with this instead of accepting. */
  rcptReply: string | undefined;
  close(): Promise<void>;
}

export async function startFakeSmtpServer(): Promise<FakeSmtpServer> {
  const sockets = new Set<Socket>();
  const received: ReceivedMail[] = [];
  const dataReplies: string[] = [];
  let accepted = 0;

  const state: { rcptReply: string | undefined } = { rcptReply: undefined };

  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => undefined);
    let buffer = '';
    let data: string | undefined;
    let from = '';
    let to: string[] = [];
    const reply = (line: string) => socket.write(`${line}\r\n`);

    socket.setEncoding('utf8');
    reply('220 fake ESMTP');
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      for (;;) {
        if (data !== undefined) {
          const end = buffer.indexOf('\r\n.\r\n');
          if (end === -1) return;
          data = buffer.slice(0, end);
          buffer = buffer.slice(end + 5);
          received.push({ from, to, data });
          data = undefined;
          accepted += 1;
          reply(dataReplies.shift() ?? `250 Ok fake-message-${accepted}`);
          continue;
        }
        const newline = buffer.indexOf('\r\n');
        if (newline === -1) return;
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 2);
        const command = line.slice(0, 4).toUpperCase();
        if (command === 'EHLO') reply('250-fake\r\n250 AUTH PLAIN');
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
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  return {
    port: (server.address() as AddressInfo).port,
    received,
    dataReplies,
    get rcptReply() {
      return state.rcptReply;
    },
    set rcptReply(value: string | undefined) {
      state.rcptReply = value;
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
