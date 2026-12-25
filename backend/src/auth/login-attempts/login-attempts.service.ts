import { Injectable, Logger } from '@nestjs/common';
import { Clock } from '../../common/clock/clock.js';
import { DomainError } from '../../common/errors/domain-error.js';
import { normalizeEmail } from '../../common/normalize-email.js';
import { LoginAttemptsRepository, type ReservedAttempt } from './login-attempts.repository.js';
import { normalizeOrigin } from './origin-key.js';

/** BR-001-15: 10 attempts within 15 minutes, then 15 minutes of refusal. */
export const LOGIN_ATTEMPT_RULE = {
  limit: 10,
  windowMs: 15 * 60 * 1000,
  banMs: 15 * 60 * 1000,
} as const;

const emailKey = (email: string) => `email:${normalizeEmail(email)}`;
const ipKey = (ip: string) => `ip:${normalizeOrigin(ip)}`;

/**
 * What `reserve` counted: the instant of the attempt, which `recordSuccess` gives back (the clock
 * may have moved on while the password was compared).
 */
export interface AttemptReservation {
  readonly at: Date;
}

/**
 * Sign-in throttle (BR-001-15, SC-04, DL-001-08): per email and per origin, expiring on its own,
 * never locking the account. The window is rolling: an attempt counts for exactly 15 minutes
 * (the interval `(now - 15 min, now]`), so failures leave the count one by one instead of all at
 * once.
 *
 * Every attempt is counted when it starts (`reserve`), before the password is compared, in one
 * atomic step per key. That is what stops parallel guesses: they are numbered 1..N by the
 * database, and only the first ten are allowed on to the (slow) comparison. A failed password
 * simply keeps the count it reserved. The 10th attempt may still succeed; the 11th within the
 * window is refused even with the right password, and the ban then runs 15 minutes from that
 * refusal.
 *
 * The origin is counted first: a refused origin is answered before the email's attempt is counted,
 * whether its requests arrive one by one or in parallel. An attempt the email then refuses gives
 * its origin reservation back. Until it does, it counts towards the origin's limit, so such
 * attempts arriving in parallel can reach that limit; a ban they trigger runs its 15 minutes. An
 * origin already holding ten counted attempts is refused, and its ban starts, even when the email
 * would refuse too.
 */
@Injectable()
export class LoginAttemptsService {
  private readonly logger = new Logger(LoginAttemptsService.name);

  constructor(
    private readonly attempts: LoginAttemptsRepository,
    private readonly clock: Clock, // AR-24
  ) {}

  /**
   * Counts the attempt; throws TOO_MANY_ATTEMPTS when the email or the origin is over the limit.
   * Returns the reservation to hand back to `recordSuccess`.
   */
  async reserve(email: string, ip: string): Promise<AttemptReservation> {
    const now = this.clock.now();
    const origin = ipKey(ip);
    if (isRefused(await this.attempts.reserve(origin, now, LOGIN_ATTEMPT_RULE), now)) {
      throw new DomainError('TOO_MANY_ATTEMPTS');
    }
    let counted: ReservedAttempt;
    try {
      counted = await this.attempts.reserve(emailKey(email), now, LOGIN_ATTEMPT_RULE);
    } catch (error) {
      await this.giveBack(origin, now);
      throw error;
    }
    if (isRefused(counted, now)) {
      // An attempt refused for the email is not charged to the origin, so locking a victim's
      // email does not also run up the victim's own origin.
      await this.giveBack(origin, now);
      throw new DomainError('TOO_MANY_ATTEMPTS');
    }
    return { at: now };
  }

  /**
   * Returns the origin reservation of an attempt that goes no further. Best effort, so the caller
   * answers with what stopped the attempt: an entry that could not be removed leaves the
   * window on its own within 15 minutes.
   */
  private async giveBack(origin: string, at: Date): Promise<void> {
    await this.attempts.release(origin, at).catch((error: unknown) => {
      // SC-15: the name only; the key holds an address and a message could repeat it.
      const name = error instanceof Error ? error.name : 'unknown';
      this.logger.warn(`sign-in attempt reservation not released: ${name}`);
    });
  }

  /**
   * SPEC-010 BR-010-15 / AR-31: JOB ONLY. The counter of an email is a row keyed by the address
   * itself, so the purge of the account that owned it removes the row too (it would expire within
   * 15 minutes on its own, but a database search for the address must find nothing).
   */
  async forgetEmail(email: string): Promise<void> {
    await this.attempts.clear(emailKey(email));
  }

  /**
   * A successful sign-in clears the email's counter and removes its own reservation from the
   * origin's attempts, so successes never build towards a ban (BR-001-15).
   */
  async recordSuccess(email: string, ip: string, reservation: AttemptReservation): Promise<void> {
    await Promise.all([
      this.attempts.clear(emailKey(email)),
      this.attempts.release(ipKey(ip), reservation.at),
    ]);
  }
}

function isRefused(reserved: ReservedAttempt, now: Date): boolean {
  return reserved.blockedUntil !== undefined && reserved.blockedUntil > now;
}
