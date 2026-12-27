// AR-53: what another module may ask of a failed send, without knowing the mailer.
import { MailError } from '../mailer.js';

/**
 * Whether the failure of a send proves that the message was not accepted, so nobody will get it. False
 * for anything else, a crash or a lost answer among them: the message may arrive.
 */
export function wasNotAccepted(error: unknown): boolean {
  return error instanceof MailError && error.notAccepted;
}
