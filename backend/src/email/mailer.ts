// AR-10: the outgoing e-mail server behind a port named for its role. EmailService composes the
// messages and depends on this only; SmtpMailer is the one adapter and the only file that imports
// `nodemailer`. Tests use FakeMailer (TS-03).
import type { MailType } from './domain/mail-type.js';

export interface MailMessage {
  readonly type: MailType;
  readonly to: string;
  readonly subject: string;
  /** The HTML part; every e-mail of the product has one, beside its text. */
  readonly html?: string;
  readonly text?: string;
  readonly replyTo?: string;
  /**
   * The one-click unsubscribe address (RFC 8058), on optional e-mails only: becomes the
   * List-Unsubscribe header, with List-Unsubscribe-Post beside it (SPEC-008 BR-008-12).
   */
  readonly unsubscribeUrl?: string;
}

export interface MailReceipt {
  /** The id the sender gave the message; absent when its answer carries none. */
  readonly messageId?: string;
}

/**
 * The code of a send that could not get its turn under the send rate in time: nothing was handed to
 * the server.
 */
export const MAIL_WAIT_EXCEEDED = 'MAIL_WAIT_EXCEEDED';

/**
 * SC-15: what a failed send rejects with. It carries a code and nothing the server said: no
 * address, no reply text, no `cause`.
 */
export abstract class MailError extends Error {
  /**
   * `notAccepted`: the failure proves that the server did not accept the message. False when that is
   * not known: it may have been accepted, so it may arrive.
   */
  constructor(
    readonly code: string,
    readonly notAccepted = false,
  ) {
    super(`The e-mail was not sent (${code})`);
  }
}

/** It may work later: the rate or quota, another 4xx reply, no answer or no connection. */
export class TemporaryMailError extends MailError {
  override readonly name = 'TemporaryMailError';
}

/** Trying again as it is will not work. */
export class PermanentMailError extends MailError {
  override readonly name = 'PermanentMailError';
}

/** An abstract class rather than an interface so it doubles as the Nest injection token. */
export abstract class Mailer {
  /** False when no mail server is configured (development): nothing can be sent. */
  abstract readonly configured: boolean;

  /**
   * Resolves once the sender ACCEPTED the message, which says nothing about its delivery. Rejects
   * with a MailError.
   */
  abstract send(message: MailMessage): Promise<MailReceipt>;
}
