// AR-38: the HTTP status of every code. A Record over ErrorCode, so a code added to the catalogue
// without a status fails to compile.
import { HttpStatus } from '@nestjs/common';
import type { ErrorCode } from './codes.js';

export const ERROR_STATUS: Record<ErrorCode, HttpStatus> = {
  VALIDATION_FAILED: HttpStatus.BAD_REQUEST,
  BAD_REQUEST: HttpStatus.BAD_REQUEST,
  UNAUTHENTICATED: HttpStatus.UNAUTHORIZED,
  FORBIDDEN: HttpStatus.FORBIDDEN,
  NOT_FOUND: HttpStatus.NOT_FOUND,
  PAYLOAD_TOO_LARGE: HttpStatus.PAYLOAD_TOO_LARGE,
  INTERNAL_ERROR: HttpStatus.INTERNAL_SERVER_ERROR,
  TOO_MANY_REQUESTS: HttpStatus.TOO_MANY_REQUESTS,
  // SPEC-005 (AR-35): a search or options query ran past its time limit; try again shortly.
  SEARCH_BUSY: HttpStatus.SERVICE_UNAVAILABLE,

  AUCTION_NOT_FOUND: HttpStatus.NOT_FOUND,
  USER_NOT_FOUND: HttpStatus.NOT_FOUND,
  REMINDER_NOT_FOUND: HttpStatus.NOT_FOUND,
  SAVED_FILTER_NOT_FOUND: HttpStatus.NOT_FOUND,
  COUPON_NOT_FOUND: HttpStatus.NOT_FOUND,
  SUBSCRIPTION_NOT_FOUND: HttpStatus.NOT_FOUND,
  MAINTENANCE_WINDOW_NOT_FOUND: HttpStatus.NOT_FOUND,
  // SPEC-011: no such current member in the caller's office; another office's id answers the same.
  OFFICE_MEMBER_NOT_FOUND: HttpStatus.NOT_FOUND,

  // 401 means "not signed in" and the frontend treats it so; a wrong current password on a
  // signed-in request is a 400.
  INVALID_CREDENTIALS: HttpStatus.UNAUTHORIZED,
  CURRENT_PASSWORD_INCORRECT: HttpStatus.BAD_REQUEST,
  PASSWORD_ALREADY_SET: HttpStatus.CONFLICT,
  OAUTH_ACCOUNT_HAS_NO_PASSWORD: HttpStatus.CONFLICT,
  EMAIL_ALREADY_REGISTERED: HttpStatus.CONFLICT,
  EMAIL_ALREADY_VERIFIED: HttpStatus.CONFLICT,
  // BR-001-26 / D-63: the email of an account is read-only.
  EMAIL_CHANGE_UNAVAILABLE: HttpStatus.CONFLICT,
  OAUTH_ACCOUNT_NEEDS_NO_VERIFICATION: HttpStatus.CONFLICT,
  INVALID_VERIFICATION_TOKEN: HttpStatus.BAD_REQUEST,
  INVALID_RESET_TOKEN: HttpStatus.BAD_REQUEST,
  UNSUBSCRIBE_LINK_INVALID: HttpStatus.NOT_FOUND,
  GOOGLE_ACCOUNT_WITHOUT_EMAIL: HttpStatus.UNAUTHORIZED,
  // BR-001-08: Google did not vouch for the address.
  GOOGLE_EMAIL_NOT_VERIFIED: HttpStatus.UNAUTHORIZED,
  // BR-001-16, BR-001-11: the account is not active, or Google's identity belongs to another
  // account; also an aborted or failed Google consent.
  GOOGLE_SIGN_IN_FAILED: HttpStatus.UNAUTHORIZED,
  // BR-001-20: the one-time code of the return from Google is unknown, used or expired.
  INVALID_GOOGLE_CODE: HttpStatus.BAD_REQUEST,
  // BR-001-15: too many failed sign-ins; the throttle answers even when the password is right.
  TOO_MANY_ATTEMPTS: HttpStatus.TOO_MANY_REQUESTS,
  // SC-04: this account asked for a confirmation e-mail within the last 2 minutes, or 5 times within
  // the hour; the context has the seconds to wait.
  CONFIRMATION_RESEND_LIMITED: HttpStatus.TOO_MANY_REQUESTS,
  // SPEC-009 BR-009-20: the credentials (or the Google identity) are right and the account is
  // deactivated; the frontend shows the support address. 403, not 401: 401 means "not signed in" to
  // the frontend, and this is a sign-in that was understood and refused.
  ACCOUNT_DEACTIVATED: HttpStatus.FORBIDDEN,

  // SPEC-002: refusals that involve no record, so a 403 reveals nothing (AR-14 covers records).
  // BR-002-14: the route needs a persona the account's relationships do not give.
  PERSONA_REQUIRED: HttpStatus.FORBIDDEN,
  // BR-002-30 / D-47: the office's plan lapsed beyond its grace period; writes are refused.
  OFFICE_READ_ONLY: HttpStatus.FORBIDDEN,
  // SPEC-011 BR-011-05: the caller is a member of the office, and only its owner may do this.
  OFFICE_OWNER_REQUIRED: HttpStatus.FORBIDDEN,
  // SPEC-011 BR-011-40: the owner is not removed and does not leave while somebody else is in the
  // office: the ownership is passed first.
  OFFICE_HANDOVER_REQUIRED: HttpStatus.CONFLICT,
  // BR-011-11: the last member can neither leave nor be removed.
  OFFICE_LAST_MEMBER: HttpStatus.CONFLICT,
  // BR-011-39: the account of the colleague is deactivated, so they could not accept.
  OFFICE_HANDOVER_TARGET_INACTIVE: HttpStatus.CONFLICT,
  // BR-011-39: one request at a time; the owner cancels the open one to ask somebody else.
  OFFICE_HANDOVER_REQUEST_OPEN: HttpStatus.CONFLICT,
  // BR-011-39: such an e-mail to this colleague was tried in the last 24 hours, and was accepted or may
  // have been; the context says from when another may go (`availableAt`).
  OFFICE_HANDOVER_EMAIL_LIMITED: HttpStatus.TOO_MANY_REQUESTS,
  // AR-14: one answer for a request that expired, was cancelled or replaced, or is not the caller's.
  OFFICE_HANDOVER_REQUEST_NOT_FOUND: HttpStatus.NOT_FOUND,
  // BR-011-40, BR-010-13: the holder owns an office with other members. It is about their own office,
  // so it reveals nothing.
  ACCOUNT_OWNS_OFFICE_WITH_MEMBERS: HttpStatus.CONFLICT,
  // BR-009-22: the deactivated account an admin closes owns an office where another account is
  // active. Only an admin sees it. A code of its own: what to do is not what the holder does.
  ACCOUNT_OWNS_OFFICE_WITH_ACTIVE_MEMBER: HttpStatus.CONFLICT,

  // SPEC-010 BR-010-05: a new version of the terms or the policy is in force and the account has not
  // accepted it; the context lists the documents. A 403 involves no record (AR-14).
  TERMS_ACCEPTANCE_REQUIRED: HttpStatus.FORBIDDEN,
  // BR-010-01, BR-010-05: the version the request names is not the current one; ask again.
  TERMS_VERSION_OUTDATED: HttpStatus.CONFLICT,
  // BR-010-13: deleting the account needs a current password or a fresh Google sign-in, and the
  // account has neither to give (no password and no Google identity).
  REAUTHENTICATION_UNAVAILABLE: HttpStatus.CONFLICT,
  // BR-010-11: the export the owner asked for is still being built.
  EXPORT_NOT_READY: HttpStatus.CONFLICT,
  // BR-010-11: the owner's export is past its 7 days (or was deleted); ask for another. Only the
  // owner ever sees it: another account's id is the same 404 as a missing one (AR-14).
  EXPORT_EXPIRED: HttpStatus.GONE,
  // BR-010-25: the feature handles third parties' data and the lawyer's validation is not recorded
  // in a production-like environment. The context names the scope only. A 403 involves no record.
  LEGAL_VALIDATION_REQUIRED: HttpStatus.FORBIDDEN,

  PLAN_NOT_ALLOWED: HttpStatus.FORBIDDEN,
  INVALID_PLAN: HttpStatus.BAD_REQUEST,
  // Stripe answered without a checkout URL: an upstream failure, not the caller's.
  CHECKOUT_SESSION_FAILED: HttpStatus.BAD_GATEWAY,
  INVALID_WEBHOOK_SIGNATURE: HttpStatus.BAD_REQUEST,
  // SPEC-012 BR-012-13: another delivery is syncing the same subscription; the provider retries.
  WEBHOOK_BUSY: HttpStatus.SERVICE_UNAVAILABLE,
  COUPON_INVALID: HttpStatus.BAD_REQUEST,
  // SPEC-012 BR-012-08: the office already has a subscription in effect; change it instead.
  SUBSCRIPTION_ALREADY_ACTIVE: HttpStatus.CONFLICT,
  // BR-012-19: there is nothing in effect to cancel.
  SUBSCRIPTION_NOT_CANCELABLE: HttpStatus.CONFLICT,
  // BR-012-16..18: the subscription is not in a state that allows this change.
  SUBSCRIPTION_NOT_CHANGEABLE: HttpStatus.CONFLICT,
  // A checkout of the same buyer (or office) is open or its payment is being confirmed.
  CHECKOUT_IN_PROGRESS: HttpStatus.CONFLICT,
  // BR-012-07: no office can be created for a first payment yet (SPEC-011): nothing is charged.
  OFFICE_CREATION_UNAVAILABLE: HttpStatus.SERVICE_UNAVAILABLE,
  // The payment provider's billing portal could not be opened: an upstream failure.
  BILLING_PORTAL_FAILED: HttpStatus.BAD_GATEWAY,
  // The payment provider rejected a plan change (e.g. a price it cannot switch to): upstream.
  CHANGE_PLAN_FAILED: HttpStatus.BAD_GATEWAY,
  // The provider could not compute the prorated amount of an upgrade (nothing was changed): upstream.
  CHANGE_PREVIEW_FAILED: HttpStatus.BAD_GATEWAY,
  // BR-012-16: the quote the member confirmed no longer holds (expired, or the amount or the period
  // changed): nothing was charged; ask again and confirm the new amount.
  QUOTE_STALE: HttpStatus.CONFLICT,
  // The provider could not list the invoices (BR-012-11): the plan page works without them.
  BILLING_HISTORY_UNAVAILABLE: HttpStatus.BAD_GATEWAY,
  // BR-012-29: another request to cancel is refunding this subscription right now; retry shortly.
  CANCEL_IN_PROGRESS: HttpStatus.CONFLICT,
  // BR-012-31: the office passed to this owner and the former one's payment method is still being
  // removed at the provider; nothing was charged. It is tried again by itself: ask later.
  PAYER_RELEASE_PENDING: HttpStatus.CONFLICT,
  // BR-012-31: nobody pays this plan: its owner adds a payment method first. Nothing was charged.
  PAYMENT_METHOD_REQUIRED: HttpStatus.CONFLICT,
  // BR-012-23 / BR-012-25: the office is at its active-journey limit.
  JOURNEY_LIMIT_REACHED: HttpStatus.CONFLICT,

  SAVED_FILTER_LIMIT_REACHED: HttpStatus.CONFLICT,
  SAVED_FILTER_NAME_TAKEN: HttpStatus.CONFLICT,

  // SPEC-009 BR-009-08: the requester's own request is closed; its permission can no longer be
  // withdrawn because there is nothing left to withdraw. Only the owner ever sees it: another
  // account's id is the same 404 as a missing one (AR-14).
  SUPPORT_REQUEST_CLOSED: HttpStatus.CONFLICT,
  // SPEC-009 BR-009-15, BR-009-17: the account is not in the state the change needs (deactivating a
  // deactivated or closed account, reactivating one that is not deactivated). Only an admin sees it.
  ACCOUNT_STATE_CONFLICT: HttpStatus.CONFLICT,
  // SPEC-009 BR-009-19: an admin cannot deactivate the account they are signed in with. No record is
  // involved that the caller may not know (it is their own), so a 403 reveals nothing.
  CANNOT_DEACTIVATE_OWN_ACCOUNT: HttpStatus.FORBIDDEN,
  // SPEC-009 BR-009-22: the typed e-mail is not the account's. A 400: the request is wrong, and the
  // admin reads that e-mail on the record already.
  ACCOUNT_EMAIL_MISMATCH: HttpStatus.BAD_REQUEST,
  // SPEC-009 BR-009-19 / SPEC-010 (#194): closing the account of the only active admin. The caller
  // is that admin and the account is their own, so the answer reveals nothing they may not know.
  LAST_ADMIN: HttpStatus.CONFLICT,

  REMINDER_ALREADY_SENT: HttpStatus.CONFLICT,
  REMINDER_DATE_IN_PAST: HttpStatus.BAD_REQUEST,
  AUCTION_ALREADY_STARTED: HttpStatus.CONFLICT,
  AUCTION_NOT_ACTIVE: HttpStatus.CONFLICT,
  REMINDER_ROUND_NOT_FOUND: HttpStatus.UNPROCESSABLE_ENTITY,
  REMINDER_DUPLICATE: HttpStatus.CONFLICT,
  // SPEC-007: the account already holds the most scheduled reminders it may.
  REMINDER_LIMIT_REACHED: HttpStatus.CONFLICT,
  REMINDER_DAILY_LIMIT_REACHED: HttpStatus.CONFLICT,
  REMINDER_EMAILS_OFF: HttpStatus.CONFLICT,
  EMAIL_VERIFICATION_REQUIRED: HttpStatus.FORBIDDEN,

  // SPEC-008: a preference change the account may not make; the event types are public, so a 422
  // reveals nothing and the whole list is refused.
  NOTIFICATION_EVENT_UNKNOWN: HttpStatus.UNPROCESSABLE_ENTITY,
  NOTIFICATION_EVENT_NOT_OFFERED: HttpStatus.UNPROCESSABLE_ENTITY,
  NOTIFICATION_EVENT_LOCKED: HttpStatus.UNPROCESSABLE_ENTITY,
  NOTIFICATION_CHANNEL_UNAVAILABLE: HttpStatus.UNPROCESSABLE_ENTITY,

  // BR-003-03: a started window is part of the availability record and stays.
  MAINTENANCE_WINDOW_ALREADY_STARTED: HttpStatus.CONFLICT,
};
