import { type MailMessage, type MailReceipt, Mailer } from '../../src/email/mailer.js';

/** TS-03: the hand-written fake of the `Mailer` port: it records what it was asked to send. */
export class FakeMailer extends Mailer {
  configured = true;
  readonly sent: MailMessage[] = [];
  /** What the next sends reject with, in order. */
  readonly failures: Error[] = [];
  receipt: MailReceipt = {};

  async send(message: MailMessage): Promise<MailReceipt> {
    const failure = this.failures.shift();
    if (failure) throw failure;
    this.sent.push(message);
    return this.receipt;
  }
}
