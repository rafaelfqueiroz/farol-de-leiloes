import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import {
  getVerificationEmailTemplate,
  getPasswordResetEmailTemplate,
} from './templates/verification.template.js';
import { getPaymentFailedEmailTemplate } from './templates/payment-failed.template.js';
import { renderEmail } from './layout/render-email.js';
import { getImportAlertEmail } from './templates/import-alert.template.js';
import type { ImportAlertContent } from '../auctions/domain/import-alert-content.js';
import {
  getSupportConfirmationEmail,
  getSupportNoticeEmail,
  type SupportConfirmationInput,
  type SupportNoticeInput,
} from './templates/support.template.js';
import {
  getAuctionReminderEmailTemplate,
  type ReminderEmailPayload,
} from '../reminders/templates/reminder.template.js';
import { type MailMessage, type MailReceipt, Mailer } from './mailer.js';

/** SPEC-009 BR-009-07: what the confirmation to a requester is made of. */
export interface SupportConfirmationMail extends SupportConfirmationInput {
  readonly to: string;
}

/** SPEC-009 BR-009-10: what the notice to the support team is made of. */
export interface SupportNoticeMail extends SupportNoticeInput {
  readonly to: string;
}

// SC-15 / SC-16 / AR-46: no recipient address, name, message content or token link is logged,
// including when SMTP is unavailable in development.
/** What a reminder e-mail is made of; the service adds the link to the property's page. */
export type ReminderEmailInput = Omit<ReminderEmailPayload, 'propertyUrl'>;

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);

  constructor(
    private configService: ConfigService<Env, true>,
    private readonly mailer: Mailer,
  ) {}

  // SC-15 / SC-16: the fallback reports only the email kind; token URLs remain secret everywhere.
  private logSimulatedEmail(kind: string): void {
    this.logger.log(`${kind} simulated (SMTP not configured)`);
  }

  /**
   * The one way a message leaves. A reply reaches the support mailbox, on every e-mail (the owner's
   * decision of 2026-12-22); a message that names its own Reply-To keeps it (the notice to the team).
   */
  private send(message: MailMessage): Promise<MailReceipt> {
    return this.mailer.send({
      replyTo: this.configService.get('SUPPORT_EMAIL', { infer: true }),
      ...message,
    });
  }

  async sendVerificationEmail(email: string, token: string, name: string): Promise<MailReceipt> {
    const frontendUrl = this.configService.get('FRONTEND_URL', { infer: true });
    const verificationUrl = `${frontendUrl}/verify-email/${token}`;

    if (!this.mailer.configured) {
      this.logSimulatedEmail('Verification email');
      return {};
    }

    const receipt = await this.send({
      type: 'verification',
      to: email,
      subject: 'Verifique seu e-mail - Farol dos Leilões',
      html: getVerificationEmailTemplate(name, verificationUrl),
    });

    this.logger.log('Verification email sent');
    return receipt;
  }

  async sendPasswordResetEmail(email: string, token: string, name: string): Promise<MailReceipt> {
    const frontendUrl = this.configService.get('FRONTEND_URL', { infer: true });
    const resetUrl = `${frontendUrl}/reset-password/${token}`;

    if (!this.mailer.configured) {
      this.logSimulatedEmail('Password reset email');
      return {};
    }

    const receipt = await this.send({
      type: 'password-recovery',
      to: email,
      subject: 'Redefinir Senha - Farol dos Leilões',
      html: getPasswordResetEmailTemplate(name, resetUrl),
    });

    this.logger.log('Password reset email sent');
    return receipt;
  }

  /**
   * SPEC-009 BR-009-07: the confirmation to the requester, at the account's current address. The
   * Subject is fixed text plus the protocol, never the requester's words (no header injection, and
   * nothing typed by a person in a header). No Message-ID is set (the sender replaces it), so the
   * outbox's claim is what keeps it from being sent twice.
   * Throws when the send fails; the caller (the outbox) retries. SC-15: nothing is logged but the kind.
   */
  async sendSupportConfirmationEmail(input: SupportConfirmationMail): Promise<void> {
    if (!this.mailer.configured) {
      this.logSimulatedEmail('Support confirmation email');
      return;
    }
    const { html, text } = getSupportConfirmationEmail(input);

    await this.send({
      type: 'support-confirmation',
      to: input.to,
      subject: `Recebemos sua solicitação de suporte ${input.protocol} - Farol dos Leilões`,
      html,
      text,
    });

    this.logger.log('Support confirmation email sent');
  }

  /**
   * SPEC-009 BR-009-10: the notice to the support team's mailbox (`to`, from SUPPORT_EMAIL). Reply-To
   * is the requester, so answering the notice answers the person. The
   * Subject is fixed text plus the protocol (see above).
   */
  async sendSupportNoticeEmail(input: SupportNoticeMail): Promise<void> {
    if (!this.mailer.configured) {
      this.logSimulatedEmail('Support notice email');
      return;
    }
    const { html, text } = getSupportNoticeEmail(input);

    await this.send({
      type: 'support-notice',
      to: input.to,
      replyTo: input.requesterEmail,
      subject: `[Suporte] Nova solicitação ${input.protocol}`,
      html,
      text,
    });

    this.logger.log('Support notice email sent'); // SC-15: no recipient, no content
  }

  async sendReminderEmail(email: string, input: ReminderEmailInput): Promise<MailReceipt> {
    if (!this.mailer.configured) {
      this.logger.log(
        `Reminder email simulated (development mode, SMTP not configured): auction ${input.auctionCode}`,
      );
      return {};
    }

    const receipt = await this.send({
      type: 'reminder',
      to: email,
      subject: `Lembrete: leilão ${input.auctionCode} - Farol dos Leilões`,
      // BR-007-21: the link is the property's page on the site.
      html: getAuctionReminderEmailTemplate({
        ...input,
        propertyUrl: `${this.configService.get('FRONTEND_URL', { infer: true })}/auction/${encodeURIComponent(input.auctionCode)}`,
      }),
    });

    this.logger.log('Reminder email sent');
    return receipt;
  }

  /**
   * SPEC-012 BR-012-20: tells a member of an office that a renewal payment failed, with the link
   * to update the payment method. SC-15: no address and no name is logged.
   */
  async sendPaymentFailedEmail(email: string, name?: string): Promise<void> {
    if (!this.mailer.configured) {
      this.logSimulatedEmail('Payment failed email');
      return;
    }

    const frontendUrl = this.configService.get('FRONTEND_URL', { infer: true });

    await this.send({
      type: 'payment-failed',
      to: email,
      subject: 'Falha no pagamento do plano - Farol dos Leilões',
      html: getPaymentFailedEmailTemplate(name, `${frontendUrl}/office/plan`),
    });

    this.logger.log('Payment failed email sent');
  }

  /**
   * SPEC-008 BR-008-27: one account's daily digest, already composed, as plain text. A batch e-mail:
   * account e-mails and the other transactional ones go ahead of it. Rejects with the sender's
   * `MailError`; the job decides what to do. SC-15: nothing of the message or the address is logged.
   */
  async sendDigestEmail(
    email: string,
    message: { subject: string; text: string; unsubscribeUrl: string },
  ): Promise<MailReceipt> {
    if (!this.mailer.configured) {
      this.logSimulatedEmail('Digest email');
      return {};
    }

    return this.send({
      type: 'digest',
      to: email,
      subject: message.subject,
      text: message.text,
      unsubscribeUrl: message.unsubscribeUrl, // BR-008-12: List-Unsubscribe, one-click
    });
  }

  /**
   * SPEC-004 BR-004-29: tells a platform admin that the Caixa import of a Brasília day ended badly
   * (failed, rejected list, no new list on a business day, or a blocked collection). The content is
   * the fixed text of the run's reason code, never an error message (SC-15), in HTML and plain text
   * (SPEC-008 BR-008-34); no address is logged. Throws when SMTP refuses, so the caller can release
   * its claim.
   */
  async sendImportAlertEmail(email: string, alert: ImportAlertContent): Promise<void> {
    if (!this.mailer.configured) {
      this.logSimulatedEmail('Import alert email');
      return;
    }

    await this.send({
      type: 'import-alert',
      to: email,
      ...renderEmail(
        getImportAlertEmail(alert),
        this.configService.get('FRONTEND_URL', { infer: true }),
      ),
    });

    this.logger.log('Import alert email sent');
  }
}
