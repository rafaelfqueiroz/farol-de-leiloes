import type { EmailService } from '../../src/email/email.service.js';
import { type MailReceipt, TemporaryMailError } from '../../src/email/mailer.js';

type Args<K extends keyof EmailService> = Parameters<EmailService[K]>;

/**
 * The slice of `EmailService` that `AuthService`, the reminders scheduler and the support outbox
 * call, with the real parameter types (TS-03).
 */
interface EmailPort {
  sendVerificationEmail(...args: Args<'sendVerificationEmail'>): Promise<MailReceipt>;
  sendPasswordResetEmail(...args: Args<'sendPasswordResetEmail'>): Promise<MailReceipt>;
  sendReminderEmail(...args: Args<'sendReminderEmail'>): Promise<MailReceipt>;
  sendDigestEmail(...args: Args<'sendDigestEmail'>): Promise<MailReceipt>;
  sendSupportConfirmationEmail(...args: Args<'sendSupportConfirmationEmail'>): Promise<void>;
  sendSupportNoticeEmail(...args: Args<'sendSupportNoticeEmail'>): Promise<void>;
  sendPaymentFailedEmail(...args: Args<'sendPaymentFailedEmail'>): Promise<void>;
  sendImportAlertEmail(...args: Args<'sendImportAlertEmail'>): Promise<void>;
  sendOwnershipRequestEmail(...args: Args<'sendOwnershipRequestEmail'>): Promise<MailReceipt>;
}

interface Deferred {
  promise: Promise<void>;
  resolve(): void;
  reject(error: Error): void;
}

function deferred(): Deferred {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/**
 * TS-03 / TS-07: records the emails instead of sending them; nothing reaches SMTP. Inject it
 * with `fake as unknown as EmailService`.
 */
export class FakeEmailSender implements EmailPort {
  readonly verificationEmails: Array<{ email: string; token: string; name: string }> = [];
  readonly recoveryEmails: Array<{
    email: string;
    token: string;
    name: string;
    addressConfirmed: boolean;
  }> = [];
  readonly reminderEmails: Array<{ email: string; payload: Args<'sendReminderEmail'>[1] }> = [];
  /** SPEC-008: the daily digests delivered. */
  readonly digestEmails: Array<{ email: string; message: Args<'sendDigestEmail'>[1] }> = [];
  /** What the next digest sends reject with, in order. */
  readonly digestFailures: Error[] = [];
  /** SPEC-009 BR-009-07: the confirmations delivered to requesters. */
  readonly supportConfirmations: Array<Args<'sendSupportConfirmationEmail'>[0]> = [];
  /** SPEC-009 BR-009-10: the notices delivered to the support mailbox. */
  readonly supportNotices: Array<Args<'sendSupportNoticeEmail'>[0]> = [];
  readonly paymentFailedEmails: Array<{
    email: string;
    name: string | undefined;
    addressConfirmed: boolean;
  }> = [];
  readonly importAlertEmails: Array<{ email: string; alert: Args<'sendImportAlertEmail'>[1] }> = [];
  /** SPEC-011 BR-011-39: the requests to take over an office. */
  readonly ownershipRequests: Array<{
    email: string;
    request: Args<'sendOwnershipRequestEmail'>[1];
  }> = [];
  /** Makes the sends to these addresses fail, as an unreachable mail server would. */
  readonly failFor = new Set<string>();
  /** Makes every import alert send fail (the mail server is down). */
  failAll = false;
  /** SPEC-008 BR-008-33: the id the sender gives the account e-mails and reminders; unset, none. */
  senderMessageId: string | undefined;
  /** Makes every support email (confirmation and notice) fail, as an SMTP server that is down would. */
  supportMailDown = false;
  private heldSupportSends: Array<Deferred> = [];
  /** How many support sends are waiting on a `holdNextSupportSend()`. */
  waitingSupportSends = 0;

  /**
   * Makes the NEXT support send (confirmation or notice) wait until the test says how it ends, like an
   * SMTP server that stalls: `succeed()` records it as delivered, `fail()` rejects it (the transport's
   * timeout). Later sends are not held.
   */
  holdNextSupportSend(): { succeed(): void; fail(): void } {
    const held = deferred();
    this.heldSupportSends.push(held);
    return { succeed: () => held.resolve(), fail: () => held.reject(new Error('smtp timeout')) };
  }

  private async passSupportGate(to: string): Promise<void> {
    const held = this.heldSupportSends.shift();
    if (held) {
      this.waitingSupportSends += 1;
      try {
        await held.promise;
      } finally {
        this.waitingSupportSends -= 1;
      }
    }
    if (this.supportMailDown || this.failFor.has(to)) throw new Error('mail server unreachable');
  }

  private receipt(): MailReceipt {
    return this.senderMessageId === undefined ? {} : { messageId: this.senderMessageId };
  }

  async sendVerificationEmail(email: string, token: string, name: string): Promise<MailReceipt> {
    this.verificationEmails.push({ email, token, name });
    return this.receipt();
  }

  async sendPasswordResetEmail(
    ...[email, token, name, addressConfirmed]: Args<'sendPasswordResetEmail'>
  ): Promise<MailReceipt> {
    this.recoveryEmails.push({ email, token, name, addressConfirmed });
    return this.receipt();
  }

  async sendReminderEmail(...[email, payload]: Args<'sendReminderEmail'>): Promise<MailReceipt> {
    if (this.failFor.has(email)) throw new Error('mail server unreachable');
    this.reminderEmails.push({ email, payload });
    return this.receipt();
  }

  async sendDigestEmail(...[email, message]: Args<'sendDigestEmail'>): Promise<MailReceipt> {
    const failure = this.digestFailures.shift();
    if (failure) throw failure;
    if (this.failFor.has(email)) throw new Error('mail server unreachable');
    this.digestEmails.push({ email, message });
    return this.receipt();
  }

  async sendPaymentFailedEmail(
    ...[email, name, addressConfirmed]: Args<'sendPaymentFailedEmail'>
  ): Promise<void> {
    if (this.failFor.has(email)) throw new Error('mail server unreachable');
    this.paymentFailedEmails.push({ email, name, addressConfirmed });
  }

  async sendOwnershipRequestEmail(
    ...[email, request]: Args<'sendOwnershipRequestEmail'>
  ): Promise<MailReceipt> {
    // A connection that is refused: surely not accepted (BR-011-39).
    if (this.failFor.has(email)) throw new TemporaryMailError('ESOCKET', true);
    this.ownershipRequests.push({ email, request });
    return this.receipt();
  }

  async sendImportAlertEmail(...[email, alert]: Args<'sendImportAlertEmail'>): Promise<void> {
    if (this.failAll || this.failFor.has(email)) throw new Error('mail server unreachable');
    this.importAlertEmails.push({ email, alert });
  }

  async sendSupportConfirmationEmail(
    ...[mail]: Args<'sendSupportConfirmationEmail'>
  ): Promise<void> {
    await this.passSupportGate(mail.to);
    this.supportConfirmations.push(mail);
  }

  async sendSupportNoticeEmail(...[mail]: Args<'sendSupportNoticeEmail'>): Promise<void> {
    await this.passSupportGate(mail.to);
    this.supportNotices.push(mail);
  }
}
