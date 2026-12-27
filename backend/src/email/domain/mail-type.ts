// SPEC-008 (#8): what an e-mail is, as a closed list. It decides the order in which e-mails wait for
// the send rate, and it is the only thing a message is tagged with (never an address or a person).
// Pure (AR-05).

export const MAIL_TYPES = [
  'verification',
  'password-recovery',
  'support-confirmation',
  'support-notice',
  'reminder',
  'payment-failed',
  'import-alert',
  'digest',
  'ownership-request',
] as const;
export type MailType = (typeof MAIL_TYPES)[number];

/** Lower goes first: account e-mails, then the other transactional ones, then batches. */
const ACCOUNT = 0;
const TRANSACTIONAL = 1;
const BATCH = 2;

const PRIORITY: Readonly<Record<MailType, number>> = {
  verification: ACCOUNT,
  'password-recovery': ACCOUNT,
  'support-confirmation': TRANSACTIONAL,
  'support-notice': TRANSACTIONAL,
  reminder: BATCH,
  'payment-failed': TRANSACTIONAL,
  'import-alert': TRANSACTIONAL,
  digest: BATCH,
  'ownership-request': ACCOUNT, // SPEC-008 BR-008-08
};

export function sendPriorityOf(type: MailType): number {
  return PRIORITY[type];
}
