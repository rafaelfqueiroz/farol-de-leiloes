// SPEC-012 BR-012-20: the PAYMENT_FAILED_NOTIFIER the billing PR binds. The office's present OWNER
// (OFFICE_MEMBERS_SOURCE, SPEC-011, read now: AR-13) gets the email with a link to update the payment
// method; the other members are not told. The webhook decides WHEN (a claim on the event, so a replay
// sends once); this decides HOW.
//
// SC-15: the log carries the office id only, never an address or a name. A send that fails throws,
// which releases the claim so the provider's retry sends the email. One whose outcome is not known
// counts as told: the owner gets at most one email per event (BR-008-31). With no owner whose account is
// active (BR-009-15) nobody is told in their place: it answers 0, which releases the claim and is no
// failure.
import { Inject, Injectable, Logger } from '@nestjs/common';
import { mayHaveBeenAccepted } from '../email/contracts/mail-failure.js';
import { EmailService } from '../email/email.service.js';
import type { OfficeMembersSource } from '../offices/contracts/office-members.source.js';
import { OFFICE_MEMBERS_SOURCE } from './ports/office-members.source.js';
import type { PaymentFailedNotifier } from './ports/payment-failed.notifier.js';

@Injectable()
export class EmailPaymentFailedNotifier implements PaymentFailedNotifier {
  private readonly logger = new Logger(EmailPaymentFailedNotifier.name);

  constructor(
    @Inject(OFFICE_MEMBERS_SOURCE) private readonly members: OfficeMembersSource,
    private readonly email: EmailService,
  ) {}

  async notifyPaymentFailed(officeId: string): Promise<number> {
    const contacts = await this.members.memberContacts(officeId);
    const owner = contacts.find(({ role }) => role === 'owner');
    if (!owner) {
      this.logger.warn(`Payment failed email not sent: no owner to tell (office ${officeId})`);
      return 0;
    }
    try {
      await this.email.sendPaymentFailedEmail(owner.email, owner.name, owner.emailVerified);
    } catch (error) {
      if (mayHaveBeenAccepted(error)) {
        this.logger.warn(
          `Payment failed email may have been sent, not repeated (office ${officeId})`,
        );
        return 1;
      }
      // The error may quote the address: only the fact is kept (SC-15).
      this.logger.warn(`Payment failed email could not be sent (office ${officeId})`);
      throw new Error('The payment failed email could not be sent');
    }
    this.logger.log(`Payment failed email sent to the owner (office ${officeId})`);
    return 1;
  }
}
