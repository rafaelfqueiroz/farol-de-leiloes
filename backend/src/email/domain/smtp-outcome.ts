// SPEC-008 (#8), SC-15: how an SMTP exchange is read. A failure becomes a temporary or a permanent
// one with a safe code, never the server's text (it can quote an address). Only a refusal that
// proves the message was not accepted, the sending-rate one, is ever tried again at once: retrying a
// timeout could send it twice, and a daily quota does not come back within a send. Pure (AR-05).

/**
 * The longest a send may wait for the send rate and between retries. Below every caller's own limit:
 * the support request's wait (6 s), the support worker's limit per send (20 s) and the reminder's
 * claim lease (10 minutes).
 */
export const MAX_SEND_WAIT_MS = 5_000;

/** The waits before the 1st and 2nd retry of a refusal for the sending rate. */
export const RATE_REFUSAL_RETRY_DELAYS_MS = [1_000, 2_000] as const;

export type MailFailureKind = 'temporary' | 'permanent';

export interface MailFailure {
  readonly kind: MailFailureKind;
  /** A stable code: safe to log and to store. */
  readonly code: string;
  /** The server refused the message for the sending rate: it was not accepted. */
  readonly refusedForRate: boolean;
  /**
   * The failure proves that the server did not accept the message. False when it cannot be told: the
   * message may have been accepted and the answer lost.
   */
  readonly notAccepted: boolean;
}

const SAFE_CODE = /^[A-Z][A-Z0-9_]{0,63}$/;
const RATE_REPLY = /maximum sending rate exceeded/i;
const QUOTA_REPLY = /daily message quota exceeded/i;
/** Without a reply from the server, these say the message or the settings are wrong. */
const PERMANENT_CODES = new Set(['EAUTH', 'EENVELOPE', 'EMESSAGE']);

/** What nodemailer says of a failure; anything may be missing. */
interface SmtpError {
  readonly code?: unknown;
  readonly responseCode?: unknown;
  readonly response?: unknown;
  /** The code of the system error behind `code`. */
  readonly originalCode?: unknown;
  /** Which wait an `ETIMEDOUT` ended. */
  readonly timeoutType?: unknown;
}

/** Steps before the message is handed over: name lookup, TLS, sign-in, sender and recipient. */
const BEFORE_MESSAGE_CODES = new Set<unknown>(['EDNS', 'ETLS', 'EAUTH', 'EENVELOPE']);
/** The other wait, `SOCKET_TIMEOUT`, is any silence of an open connection, after the message too. */
const BEFORE_MESSAGE_TIMEOUTS = new Set<unknown>([
  'CONNECT_TIMEOUT',
  'GREETING_TIMEOUT',
  'UPGRADE_TIMEOUT',
]);

/**
 * Whether the failure proves that the message was not accepted: the server refused it (a 4xx or 5xx
 * reply), or it failed before the message was handed over. Everything else cannot be told.
 */
function provesNotAccepted(error: SmtpError): boolean {
  const { code, responseCode, response, originalCode, timeoutType } = error;
  if (typeof responseCode === 'number' && responseCode >= 400) return true;
  return (
    BEFORE_MESSAGE_CODES.has(code) ||
    BEFORE_MESSAGE_TIMEOUTS.has(timeoutType) ||
    originalCode === 'ECONNREFUSED' ||
    // With no reply at all, the library itself refused the message. A reply with no code in it says
    // neither yes nor no.
    (code === 'EMESSAGE' && responseCode === undefined && response === undefined)
  );
}

export function classifySmtpFailure(error: unknown): MailFailure {
  const thrown = (error ?? {}) as SmtpError;
  const { code, responseCode, response } = thrown;
  const notAccepted = provesNotAccepted(thrown);
  const reply = typeof response === 'string' ? response : '';
  const temporary = (safe: string, refusedForRate = false): MailFailure => ({
    kind: 'temporary',
    code: safe,
    refusedForRate,
    notAccepted,
  });
  if (responseCode === 454 && RATE_REPLY.test(reply)) return temporary('MAIL_RATE_LIMITED', true);
  if (responseCode === 454 && QUOTA_REPLY.test(reply)) return temporary('MAIL_DAILY_QUOTA');

  const safe = typeof code === 'string' && SAFE_CODE.test(code) ? code : 'MAIL_SEND_FAILED';
  const permanent =
    typeof responseCode === 'number' ? responseCode >= 500 : PERMANENT_CODES.has(safe);
  return permanent
    ? { kind: 'permanent', code: safe, refusedForRate: false, notAccepted }
    : temporary(safe);
}

/** How long to wait before trying again, or nothing: give up with this failure. */
export function rateRetryDelayMs(
  failure: MailFailure,
  retriesDone: number,
  nowMs: number,
  deadlineMs: number,
): number | undefined {
  const delay = RATE_REFUSAL_RETRY_DELAYS_MS[retriesDone];
  if (!failure.refusedForRate || delay === undefined || nowMs + delay > deadlineMs) {
    return undefined;
  }
  return delay;
}

const ACCEPTED_REPLY = /^250 Ok ([A-Za-z0-9._-]{1,200})\s*$/;

/**
 * The id the sender gave the message, as received, from a `250 Ok <id>` reply; nothing for a reply
 * of another shape. It is what the sender's own reports name the message by.
 */
export function messageIdFromReply(reply: unknown): string | undefined {
  if (typeof reply !== 'string') return undefined;
  return ACCEPTED_REPLY.exec(reply)?.[1];
}
