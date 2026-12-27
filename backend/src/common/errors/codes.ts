// AR-37: the one catalogue of error codes the API answers with. Each code is a stable contract with
// the frontend, which turns it into pt-BR text (AR-39, `errors.<CODE>` in next-intl); a frontend
// test reads this file as text, so it stays a plain list of single-quoted literals, one per line,
// with no imports. Statuses live in error-status.ts.
export const ERROR_CODES = [
  // Generic: built-in HTTP outcomes and faults (api-exception.filter.ts)
  'VALIDATION_FAILED',
  'BAD_REQUEST',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'PAYLOAD_TOO_LARGE',
  'INTERNAL_ERROR',
  'TOO_MANY_REQUESTS',
  'SEARCH_BUSY',
  // Not found
  'AUCTION_NOT_FOUND',
  'USER_NOT_FOUND',
  'REMINDER_NOT_FOUND',
  'SAVED_FILTER_NOT_FOUND',
  'COUPON_NOT_FOUND',
  'SUBSCRIPTION_NOT_FOUND',
  'MAINTENANCE_WINDOW_NOT_FOUND',
  'OFFICE_MEMBER_NOT_FOUND',
  // Accounts and sign-in
  'INVALID_CREDENTIALS',
  'CURRENT_PASSWORD_INCORRECT',
  'PASSWORD_ALREADY_SET',
  'OAUTH_ACCOUNT_HAS_NO_PASSWORD',
  'EMAIL_ALREADY_REGISTERED',
  'EMAIL_ALREADY_VERIFIED',
  'EMAIL_CHANGE_UNAVAILABLE',
  'OAUTH_ACCOUNT_NEEDS_NO_VERIFICATION',
  'INVALID_VERIFICATION_TOKEN',
  'INVALID_RESET_TOKEN',
  // SPEC-008 BR-008-12: one answer for every unsubscribe link that is not good (SC-05)
  'UNSUBSCRIBE_LINK_INVALID',
  'GOOGLE_ACCOUNT_WITHOUT_EMAIL',
  'GOOGLE_EMAIL_NOT_VERIFIED',
  'GOOGLE_SIGN_IN_FAILED',
  'INVALID_GOOGLE_CODE',
  'TOO_MANY_ATTEMPTS',
  'CONFIRMATION_RESEND_LIMITED',
  'ACCOUNT_DEACTIVATED',
  // Access (SPEC-002)
  'PERSONA_REQUIRED',
  'OFFICE_READ_ONLY',
  'OFFICE_OWNER_REQUIRED',
  // Offices (SPEC-011)
  'OFFICE_HANDOVER_REQUIRED',
  'OFFICE_LAST_MEMBER',
  // Privacy and consent (SPEC-010)
  'TERMS_ACCEPTANCE_REQUIRED',
  'TERMS_VERSION_OUTDATED',
  'REAUTHENTICATION_UNAVAILABLE',
  'EXPORT_NOT_READY',
  'EXPORT_EXPIRED',
  'LEGAL_VALIDATION_REQUIRED',
  // Plans and payments
  'PLAN_NOT_ALLOWED',
  'INVALID_PLAN',
  'CHECKOUT_SESSION_FAILED',
  'INVALID_WEBHOOK_SIGNATURE',
  'WEBHOOK_BUSY',
  'COUPON_INVALID',
  // Office billing and journey slots (SPEC-012)
  'SUBSCRIPTION_ALREADY_ACTIVE',
  'SUBSCRIPTION_NOT_CANCELABLE',
  'SUBSCRIPTION_NOT_CHANGEABLE',
  'CHECKOUT_IN_PROGRESS',
  'OFFICE_CREATION_UNAVAILABLE',
  'BILLING_PORTAL_FAILED',
  'CHANGE_PLAN_FAILED',
  'CHANGE_PREVIEW_FAILED',
  'QUOTE_STALE',
  'BILLING_HISTORY_UNAVAILABLE',
  'CANCEL_IN_PROGRESS',
  'JOURNEY_LIMIT_REACHED',
  // Saved filters
  'SAVED_FILTER_LIMIT_REACHED',
  'SAVED_FILTER_NAME_TAKEN',
  // Reminders
  'REMINDER_ALREADY_SENT',
  'REMINDER_DATE_IN_PAST',
  'AUCTION_ALREADY_STARTED',
  // SPEC-007 BR-007-13, BR-007-16: a reminder needs an active property and a dated round; an identical scheduled one is refused
  'AUCTION_NOT_ACTIVE',
  'REMINDER_ROUND_NOT_FOUND',
  'REMINDER_DUPLICATE',
  'REMINDER_LIMIT_REACHED',
  // SPEC-007: at most so many new reminders per account in 24 hours
  'REMINDER_DAILY_LIMIT_REACHED',
  // SPEC-008 BR-008-06: no reminder is created while reminder e-mails are off
  'REMINDER_EMAILS_OFF',
  'EMAIL_VERIFICATION_REQUIRED',
  // Support and account administration (SPEC-009)
  'SUPPORT_REQUEST_CLOSED',
  'ACCOUNT_STATE_CONFLICT',
  'CANNOT_DEACTIVATE_OWN_ACCOUNT',
  // SPEC-009 BR-009-22: the e-mail an admin typed to confirm closing an account is not the account's
  'ACCOUNT_EMAIL_MISMATCH',
  // SPEC-009 BR-009-19 / SPEC-010 (#194): the change would leave the platform with no active admin
  'LAST_ADMIN',
  // Notification preferences (SPEC-008 BR-008-03, BR-008-05, BR-008-07)
  'NOTIFICATION_EVENT_UNKNOWN',
  'NOTIFICATION_EVENT_NOT_OFFERED',
  'NOTIFICATION_EVENT_LOCKED',
  'NOTIFICATION_CHANNEL_UNAVAILABLE',
  // Maintenance windows
  'MAINTENANCE_WINDOW_ALREADY_STARTED',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];
