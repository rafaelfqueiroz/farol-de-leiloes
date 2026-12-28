import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { getPasswordResetEmail, getVerificationEmail } from './templates/verification.template.js';
import { getPaymentFailedEmail } from './templates/payment-failed.template.js';
import type { EmailContent } from './layout/blocks.js';
import { type RenderedEmail, renderEmail } from './layout/render-email.js';
import { getImportAlertEmail } from './templates/import-alert.template.js';
import type { ImportAlertContent } from '../auctions/domain/import-alert-content.js';
import {
  getSupportConfirmationEmail,
  getSupportNoticeEmail,
  type SupportConfirmationInput,
  type SupportNoticeInput,
} from './templates/support.template.js';
import {
  getOwnershipRequestEmail,
  type OwnershipRequestInput,
} from './templates/ownership-request.template.js';
import { OFFICE_PATH, PREFERENCES_PATH } from './site-paths.js';
import {
  getReminderEmail,
  type ReminderEmailPayload,
} from '../reminders/templates/reminder.template.js';
import { type MailReceipt, Mailer } from './mailer.js';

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
/** What a reminder e-mail is made of; the service adds the site's addresses. */
export type ReminderEmailInput = Omit<
  ReminderEmailPayload,
  'propertyUrl' | 'preferencesUrl' | 'unsubscribeUrl' | 'supportAddress'
> & {
  /** The account's link that stops reminder e-mails; absent when the server builds none. */
  readonly unsubscribe?: { readonly headerUrl: string; readonly pageUrl: string };
};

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

  /** Both parts of a message on the shared layout (SPEC-008 BR-008-34). */
  private render(content: EmailContent): RenderedEmail {
    return renderEmail(content, this.configService.get('FRONTEND_URL', { infer: true }));
  }

  /**
   * The support mailbox. An automatic e-mail does not come from a mailbox anybody reads: it names no
   * Reply-To and prints this address where it sends a person to the support (owner, 2026-12-25).
   * Only the two support e-mails take a reply.
   */
  private supportAddress(): string {
    return this.configService.get('SUPPORT_EMAIL', { infer: true });
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the name is used once the address is confirmed
  async sendVerificationEmail(email: string, token: string, name: string): Promise<MailReceipt> {
    const frontendUrl = this.configService.get('FRONTEND_URL', { infer: true });
    const verificationUrl = `${frontendUrl}/verify-email/${encodeURIComponent(token)}`;

    if (!this.mailer.configured) {
      this.logSimulatedEmail('Verification email');
      return {};
    }

    const receipt = await this.mailer.send({
      type: 'verification',
      to: email,
      ...this.render(getVerificationEmail(verificationUrl, this.supportAddress())),
    });

    this.logger.log('Verification email sent');
    return receipt;
  }

  async sendPasswordResetEmail(
    email: string,
    token: string,
    name: string,
    addressConfirmed: boolean,
  ): Promise<MailReceipt> {
    const frontendUrl = this.configService.get('FRONTEND_URL', { infer: true });
    const resetUrl = `${frontendUrl}/reset-password/${encodeURIComponent(token)}`;

    if (!this.mailer.configured) {
      this.logSimulatedEmail('Password reset email');
      return {};
    }

    const receipt = await this.mailer.send({
      type: 'password-recovery',
      to: email,
      ...this.render(
        getPasswordResetEmail(name, resetUrl, this.supportAddress(), addressConfirmed),
      ),
    });

    this.logger.log('Password reset email sent');
    return receipt;
  }

  /**
   * SPEC-009 BR-009-07: the confirmation to the requester, at the account's current address. The
   * Subject is fixed text plus the protocol, never the requester's words (no header injection, and
   * nothing typed by a person in a header). Reply-To is the support mailbox. No Message-ID is set
   * (the sender replaces it), so the outbox's claim is what keeps it from being sent twice.
   * Throws when the send fails; the caller (the outbox) retries. SC-15: nothing is logged but the kind.
   */
  async sendSupportConfirmationEmail(input: SupportConfirmationMail): Promise<void> {
    if (!this.mailer.configured) {
      this.logSimulatedEmail('Support confirmation email');
      return;
    }
    await this.mailer.send({
      type: 'support-confirmation',
      to: input.to,
      replyTo: this.supportAddress(), // the requester may answer it
      ...this.render(getSupportConfirmationEmail(input)),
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
    await this.mailer.send({
      type: 'support-notice',
      to: input.to,
      replyTo: input.requesterEmail,
      ...this.render(getSupportNoticeEmail(input)),
    });

    this.logger.log('Support notice email sent'); // SC-15: no recipient, no content
  }

  async sendReminderEmail(email: string, input: ReminderEmailInput): Promise<MailReceipt> {
    if (!this.mailer.configured) {
      this.logger.log(
        `Reminder email simulated (development mode, SMTP not configured): auction ${input.property.code}`,
      );
      return {};
    }

    const frontendUrl = this.configService.get('FRONTEND_URL', { infer: true });
    const { unsubscribe, ...reminder } = input;
    const receipt = await this.mailer.send({
      type: 'reminder',
      to: email,
      ...this.render(
        getReminderEmail({
          ...reminder,
          unsubscribeUrl: unsubscribe?.pageUrl,
          // BR-007-21: the link is the property's page on the site.
          propertyUrl: `${frontendUrl}/auction/${encodeURIComponent(input.property.code)}`,
          preferencesUrl: `${frontendUrl}${PREFERENCES_PATH}`,
          supportAddress: this.supportAddress(),
        }),
      ),
      // BR-008-12: List-Unsubscribe, one-click. Never logged (SC-15).
      ...(unsubscribe ? { unsubscribeUrl: unsubscribe.headerUrl } : {}),
    });

    this.logger.log('Reminder email sent');
    return receipt;
  }

  /**
   * SPEC-012 BR-012-20: tells the owner of an office that a renewal payment failed, with the link
   * to update the payment method. SC-15: no address and no name is logged.
   */
  async sendPaymentFailedEmail(
    email: string,
    name: string | undefined,
    addressConfirmed: boolean,
  ): Promise<void> {
    if (!this.mailer.configured) {
      this.logSimulatedEmail('Payment failed email');
      return;
    }

    const frontendUrl = this.configService.get('FRONTEND_URL', { infer: true });

    await this.mailer.send({
      type: 'payment-failed',
      to: email,
      ...this.render(
        getPaymentFailedEmail(
          name,
          `${frontendUrl}/office/plan`,
          this.supportAddress(),
          addressConfirmed,
        ),
      ),
    });

    this.logger.log('Payment failed email sent');
  }

  /**
   * SPEC-011 BR-011-39: asks a member to take over their office. An account notification (SPEC-008
   * BR-008-08): no preference turns it off. Rejects with the sender's `MailError`. SC-15: no address,
   * no name and no office is logged.
   */
  async sendOwnershipRequestEmail(
    email: string,
    request: OwnershipRequestInput,
  ): Promise<MailReceipt> {
    if (!this.mailer.configured) {
      this.logSimulatedEmail('Ownership request email');
      return {};
    }

    const frontendUrl = this.configService.get('FRONTEND_URL', { infer: true });
    const receipt = await this.mailer.send({
      type: 'ownership-request',
      to: email,
      ...this.render(
        getOwnershipRequestEmail(request, `${frontendUrl}${OFFICE_PATH}`, this.supportAddress()),
      ),
    });

    this.logger.log('Ownership request email sent');
    return receipt;
  }

  /**
   * SPEC-008 BR-008-27: one account's daily digest, already composed (HTML and plain text on the
   * shared layout, BR-008-34). A batch e-mail: account e-mails and the other transactional ones go
   * ahead of it. It names no Reply-To (see `supportAddress`). Rejects with the sender's
   * `MailError`; the job decides what to do. SC-15: nothing of the message or the address is logged.
   */
  async sendDigestEmail(
    email: string,
    message: { subject: string; html: string; text: string; unsubscribeUrl: string },
  ): Promise<MailReceipt> {
    if (!this.mailer.configured) {
      this.logSimulatedEmail('Digest email');
      return {};
    }

    return this.mailer.send({
      type: 'digest',
      to: email,
      subject: message.subject,
      html: message.html,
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

    await this.mailer.send({
      type: 'import-alert',
      to: email,
      ...this.render(getImportAlertEmail(alert)),
    });

    this.logger.log('Import alert email sent');
  }
}
