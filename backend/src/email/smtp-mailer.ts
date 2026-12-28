// AR-10: the SMTP adapter of the Mailer port (Amazon SES over SMTP in production, any SMTP server
// elsewhere). SC-15: nothing of a message and nothing the server says is logged or passed on.
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import { Clock } from '../common/clock/clock.js';
import { Sleeper } from '../common/clock/sleeper.js';
import { logSafeError } from '../common/errors/log-safe-error.js';
import type { Env } from '../config/env.js';
import { sendPriorityOf } from './domain/mail-type.js';
import {
  classifySmtpFailure,
  type MailFailure,
  MAX_SEND_WAIT_MS,
  messageIdFromReply,
  rateRetryDelayMs,
} from './domain/smtp-outcome.js';
import {
  MAIL_WAIT_EXCEEDED,
  type MailError,
  type MailMessage,
  type MailReceipt,
  Mailer,
  PermanentMailError,
  TemporaryMailError,
} from './mailer.js';
import { SendLimiter } from './send-limiter.js';

/**
 * SPEC-009 BR-009-07 (security review of #186): an SMTP server that accepts the connection and then
 * stalls must not hold a send for minutes (nodemailer's defaults are 2 minutes to connect, 30 seconds for
 * the greeting and 10 minutes of socket silence). These are well inside the support outbox's claim lease
 * of 2 minutes (support/domain/mail-outbox.ts), so one send is over, one way or the other, before
 * another worker can take the request over.
 */
export const SMTP_TIMEOUTS = {
  connectionTimeout: 10_000,
  greetingTimeout: 10_000,
  socketTimeout: 15_000,
} as const;

/**
 * The nodemailer transport options for the configured SMTP account, with the bounded timeouts. The
 * transport requires TLS: implicit when `secure`, STARTTLS otherwise, with the certificate verified.
 */
export function smtpTransportOptions(account: {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
}) {
  return {
    host: account.host,
    port: account.port,
    secure: account.secure,
    requireTLS: true,
    tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' as const },
    auth: { user: account.user, pass: account.pass },
    ...SMTP_TIMEOUTS,
  };
}

function toMailError(failure: MailFailure): MailError {
  return failure.kind === 'permanent'
    ? new PermanentMailError(failure.code, failure.notAccepted)
    : new TemporaryMailError(failure.code, failure.notAccepted);
}

@Injectable()
export class SmtpMailer extends Mailer {
  private readonly logger = new Logger(SmtpMailer.name);
  private transporter: nodemailer.Transporter | null = null;
  private readonly limiter: SendLimiter;

  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly clock: Clock,
    private readonly sleeper: Sleeper,
  ) {
    super();
    this.limiter = new SendLimiter(
      clock,
      sleeper,
      config.get('MAIL_MAX_PER_SECOND', { infer: true }),
    );
    this.initializeTransporter();
  }

  get configured(): boolean {
    return this.transporter !== null;
  }

  private initializeTransporter(): void {
    const host = this.config.get('SMTP_HOST', { infer: true });
    const port = this.config.get('SMTP_PORT', { infer: true });
    const user = this.config.get('SMTP_USER', { infer: true });
    const pass = this.config.get('SMTP_PASS', { infer: true });

    if (host && port && user && pass) {
      this.transporter = nodemailer.createTransport(
        smtpTransportOptions({
          host,
          port,
          secure: this.config.get('SMTP_SECURE', { infer: true }),
          user,
          pass,
        }),
      );
      this.logger.log('Email transporter initialized');
    } else {
      this.logger.warn('SMTP configuration not found. Emails are not sent (development mode).');
    }
  }

  /**
   * Waits for the send rate (account e-mails first), sends, and tries a refusal for the rate again
   * after a short wait. All the waiting together is bounded by MAX_SEND_WAIT_MS; the send itself is
   * bounded by SMTP_TIMEOUTS. A failed send is logged once, by message type and code (SC-15).
   */
  async send(message: MailMessage): Promise<MailReceipt> {
    try {
      return await this.sendWithinBound(message);
    } catch (error) {
      this.logger.warn(`E-mail not sent (${message.type}): ${logSafeError(error)}`);
      throw error;
    }
  }

  private async sendWithinBound(message: MailMessage): Promise<MailReceipt> {
    const transporter = this.transporter;
    if (!transporter) throw new PermanentMailError('MAIL_NOT_CONFIGURED', true);
    const priority = sendPriorityOf(message.type);
    const deadlineMs = this.clock.now().getTime() + MAX_SEND_WAIT_MS;
    const mail = this.compose(message);
    let refusal: MailFailure | undefined;

    for (let retries = 0; ; retries += 1) {
      if (!(await this.limiter.acquire(priority, deadlineMs))) {
        // Never handed over, or refused for the rate: either way not accepted.
        throw new TemporaryMailError(refusal?.code ?? MAIL_WAIT_EXCEEDED, true);
      }
      try {
        const info = (await transporter.sendMail(mail)) as { response?: unknown } | undefined;
        const messageId = messageIdFromReply(info?.response);
        return messageId === undefined ? {} : { messageId };
      } catch (error) {
        const failure = classifySmtpFailure(error);
        const delayMs = rateRetryDelayMs(failure, retries, this.clock.now().getTime(), deadlineMs);
        if (delayMs === undefined) throw toMailError(failure);
        refusal = failure;
        await this.sleeper.sleep(delayMs);
      }
    }
  }

  private compose(message: MailMessage): nodemailer.SendMailOptions {
    const configurationSet = this.config.get('MAIL_CONFIGURATION_SET', { infer: true });
    const headers: Record<string, string> = {
      // RFC 8058: says the List-Unsubscribe address takes a one-click POST.
      ...(message.unsubscribeUrl === undefined
        ? {}
        : { 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }),
      // Amazon SES: the tags carry the message type only, never an address or a person's id.
      ...(configurationSet === undefined
        ? {}
        : {
            'X-SES-CONFIGURATION-SET': configurationSet,
            'X-SES-MESSAGE-TAGS': `type=${message.type}`,
          }),
    };
    return {
      from: this.config.get('EMAIL_FROM', { infer: true }),
      to: message.to,
      subject: message.subject,
      ...(message.html === undefined ? {} : { html: message.html }),
      ...(message.text === undefined ? {} : { text: message.text }),
      // A structured address: what a person typed is never parsed as a list of addresses.
      ...(message.replyTo === undefined ? {} : { replyTo: { name: '', address: message.replyTo } }),
      ...(message.unsubscribeUrl === undefined
        ? {}
        : { list: { unsubscribe: message.unsubscribeUrl } }),
      ...(Object.keys(headers).length === 0 ? {} : { headers }),
    };
  }
}
