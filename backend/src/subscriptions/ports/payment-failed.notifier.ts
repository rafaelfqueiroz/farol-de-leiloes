// SPEC-012 BR-012-20 seam: the email to the owner of the office when a renewal payment fails,
// with a link to update the payment method. The webhook decides WHEN (a claim on the event, so a
// replay sends it once); the notifier decides HOW. SubscriptionsModule binds
// `EmailPaymentFailedNotifier` (payment-failed-email.notifier.ts).

export interface PaymentFailedNotifier {
  /**
   * Tells the present owner of the office that a renewal payment failed. Answers HOW MANY people were
   * told: 1, or 0 when there is no owner to tell (none known, or their account is not active), and the
   * event's email claim is then given back. An email that may have been sent counts as told. Throws when
   * it could not be sent.
   */
  notifyPaymentFailed(officeId: string): Promise<number>;
}

export const PAYMENT_FAILED_NOTIFIER = Symbol('PAYMENT_FAILED_NOTIFIER');
