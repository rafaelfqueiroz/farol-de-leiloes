// SPEC-009 BR-009-15..BR-009-19: deactivating and reactivating an account. The ONE place an account's
// status is changed on an admin's behalf; every other write to an account stays in its own flow
// (BR-009-21: no route edits a profile, an email, personas, memberships or a plan).
//
// A change is ONE transaction: the conditional update of the account's status (which also moves its
// credential version, so every older session is dead for good: SC-03, DL-001-02), a write on the ACTING
// admin's own account (they must still be an active admin when it commits, BR-009-19), the insert of
// the history entry and, when there is one, of its reason or note. They commit together or not at all,
// so a status never changes without its entry and an entry or a text never exists for a change that did
// not happen. This also means no text can appear after a purge: only a CLOSED account is purged, a
// closed account matches neither conditional update, and a closure that races a change either commits
// first (the change is refused) or after it (the purge, later still, sees the committed text). The conditional update decides a race: of
// two admins deactivating the same account exactly one matches; the other's transaction ends in
// ACCOUNT_STATE_CONFLICT with nothing written. Two transactions that touch the same account at once
// conflict in MongoDB (a transient write conflict) and the driver retries the loser, which then meets
// the winner's state: so two admins deactivating each other cannot both succeed.
//
// A closure on the holder's request (BR-009-22) is the same transaction with a third action, in which the
// registered closure guards may refuse (SPEC-011: a deactivated owner with an active colleague); its
// effects run after the commit through the closure service the holder's own closure uses.
//
// After the commit: a deactivated account's open support grants end (BR-002-26) and its sessions are
// revoked through the auth module's exported API (both tidy-ups on top of what already refuses them, so
// a failure is logged and does not undo the change). A reactivation ends any grant left and cancels the
// account's reminders already due (BR-009-17) BEFORE the status flips (nothing can see the account
// active with them), and cancels the reminders once more after, for the instant in between. Nothing is
// deleted or moved: favorites, reminders yet to come, memberships, the subscription and the journeys are
// not touched (BR-009-16).
import { Injectable, Logger } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { type ClientSession, type Connection } from 'mongoose';
import type { AccessContext } from '../access/access-context.js';
import { canonicalObjectId, isObjectIdString } from '../access/owner-filter.js';
import { SupportGrantService } from '../admin-access/support-grant.service.js';
import { AuthService } from '../auth/auth.service.js';
import { Clock } from '../common/clock/clock.js';
import { DomainError } from '../common/errors/domain-error.js';
import { logSafeError } from '../common/errors/log-safe-error.js';
import { AccountClosureGuardRegistry } from '../privacy/registry/account-closure-guard-registry.js';
import { AccountClosureService } from '../privacy/rights/account-closure.service.js';
import { RemindersService } from '../reminders/reminders.service.js';
import { UsersService } from '../users/users.service.js';
import { AccountStatusEventsRepository } from './account-status-events.repository.js';
import { AccountStatusReasonsRepository } from './account-status-reasons.repository.js';
import {
  emailMatches,
  fitsStatus,
  isOwnAccount,
  type StatusAction,
} from './domain/account-status-change.js';

/** What a change answers: the account and the status it has now. */
export interface AccountStatusChanged {
  readonly id: string;
  readonly status: 'active' | 'deactivated' | 'closed';
  readonly at: Date;
}

@Injectable()
export class AccountStatusService {
  private readonly logger = new Logger(AccountStatusService.name);

  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly users: UsersService,
    private readonly events: AccountStatusEventsRepository,
    private readonly auth: AuthService,
    private readonly reminders: RemindersService,
    private readonly grants: SupportGrantService,
    private readonly clock: Clock, // AR-24
    private readonly reasons: AccountStatusReasonsRepository,
    private readonly closure: AccountClosureService,
    private readonly guards: AccountClosureGuardRegistry,
  ) {}

  /**
   * BR-009-15, BR-009-19: `active` -> `deactivated`, with a required reason. An admin cannot
   * deactivate the account they are signed in with (checked before anything is read). A closed,
   * pending or already deactivated account is ACCOUNT_STATE_CONFLICT; an unknown or malformed id is
   * NOT_FOUND. An admin MAY deactivate another admin: nothing in the rules forbids it, and the grant
   * service refuses a requester that is not active.
   */
  async deactivate(
    admin: AccessContext,
    requestedId: string,
    reason: string,
  ): Promise<AccountStatusChanged> {
    if (!isObjectIdString(requestedId)) throw new DomainError('NOT_FOUND');
    const accountId = canonicalObjectId(requestedId);
    if (isOwnAccount(admin.accountId, accountId)) {
      throw new DomainError('CANNOT_DEACTIVATE_OWN_ACCOUNT');
    }
    const at = await this.change(admin, accountId, 'deactivated', reason);
    // The credential version already ended every session (SC-03); revoking them is the tidy-up.
    await this.auth.endAllSessionsAndLinks(accountId).catch((error: unknown) => {
      // SC-15: the kind of failure only. The change stands: no session of the old credential works.
      this.logger.warn(
        `Sessions of a deactivated account not all revoked (${logSafeError(error)})`,
      );
    });
    // BR-002-24, BR-002-26: a deactivated admin's open support grants end with the account, so they
    // block no other admin and do not come back with a reactivation. A failure is logged and does not
    // undo the change: `SupportGrantService.open` also ends a grant whose holder is no longer an
    // active admin, and the reactivation ends them again before the account can be used.
    await this.grants.endAllOfAdmin(accountId).catch((error: unknown) => {
      this.logger.warn(`Grants of a deactivated account not all ended (${logSafeError(error)})`);
    });
    return { id: accountId, status: 'deactivated', at };
  }

  /**
   * BR-009-17: `deactivated` -> `active`, with an optional note. No session comes back (the version
   * moved, and moves again here) and the memberships are as they were. Reminders already due are
   * cancelled, never sent late.
   */
  async reactivate(
    admin: AccessContext,
    requestedId: string,
    note: string,
  ): Promise<AccountStatusChanged> {
    if (!isObjectIdString(requestedId)) throw new DomainError('NOT_FOUND');
    const accountId = canonicalObjectId(requestedId);
    // Only an account that IS deactivated has its reminders touched: a reactivation aimed at an active
    // one is a conflict that changes nothing at all.
    const record = await this.users.findAccountRecord(accountId);
    if (!record) throw new DomainError('NOT_FOUND');
    if (record.status !== 'deactivated') throw new DomainError('ACCOUNT_STATE_CONFLICT');
    await this.reminders.cancelDueOfAccount(accountId); // BR-009-17, before the account can be active
    await this.grants.endAllOfAdmin(accountId); // BR-002-26: no earlier grant comes back
    const at = await this.change(admin, accountId, 'reactivated', note);
    await this.reminders.cancelDueOfAccount(accountId).catch((error: unknown) => {
      this.logger.warn(
        `Reminders due at a reactivation not all cancelled (${logSafeError(error)})`,
      );
    });
    return { id: accountId, status: 'active', at };
  }

  /**
   * BR-009-22: `deactivated` -> `closed` when the account's holder asked, which also starts its erasure
   * (the purge job deletes the personal data within 30 days, BR-010-15). The holder cannot do it: closing
   * needs a sign-in and a deactivated account is refused every one (BR-001-16).
   *
   * `reason` is how the person asked (required, kept only until the purge) and `confirmEmail` is the
   * account's e-mail typed in full, checked HERE and not in the screen. A malformed id and an unknown
   * account are NOT_FOUND; an account that is not deactivated is ACCOUNT_STATE_CONFLICT (an active one
   * is deactivated first: nothing here closes it); an e-mail that is not the account's is
   * ACCOUNT_EMAIL_MISMATCH; the owner of an office where another account is active is
   * ACCOUNT_OWNS_OFFICE_WITH_ACTIVE_MEMBER, from the closure guards. Then ONE transaction does the
   * conditional update (it decides a race with another admin's closure or a reactivation: exactly
   * one matches), the write on the ACTING admin (still an active admin at commit, BR-009-19) and the
   * history entry with its text. The target is not an active admin (it is deactivated), so closing
   * it can never take the last one away.
   *
   * After the commit the effects of a closure run, the same as for a holder closing their own account
   * (sessions and links, exports, reminders, the registered hooks). A failing step is logged by name and
   * the purge job repeats them, so the account is closed whatever happens there.
   */
  async closeDeactivated(
    admin: AccessContext,
    requestedId: string,
    reason: string,
    confirmEmail: string,
  ): Promise<AccountStatusChanged> {
    if (!isObjectIdString(requestedId)) throw new DomainError('NOT_FOUND');
    const accountId = canonicalObjectId(requestedId);
    // Defensive: the target is deactivated and the acting admin is active, so they can never be the
    // same account; this refuses it before anything is read all the same.
    if (isOwnAccount(admin.accountId, accountId)) {
      throw new DomainError('CANNOT_DEACTIVATE_OWN_ACCOUNT');
    }
    const record = await this.users.findAccountRecord(accountId);
    if (!record) throw new DomainError('NOT_FOUND');
    if (!fitsStatus('closed', record.status)) throw new DomainError('ACCOUNT_STATE_CONFLICT');
    if (!emailMatches(confirmEmail, record.email)) throw new DomainError('ACCOUNT_EMAIL_MISMATCH');
    const at = await this.change(admin, accountId, 'closed', reason);
    try {
      const { failedSteps, failedHooks } = await this.closure.applyClosureEffects(accountId);
      const failed = [...failedSteps, ...failedHooks];
      if (failed.length > 0) {
        // SC-15: step names only. The account IS closed; the purge job repeats these.
        this.logger.error(
          `Account closed by an admin: ${failed.length} step(s) incomplete (${failed.join(', ')}); the purge job repeats them`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Account closed by an admin: the effects did not run (${logSafeError(error)}); the purge job repeats them`,
      );
    }
    return { id: accountId, status: 'closed', at };
  }

  private async change(
    admin: AccessContext,
    accountId: string,
    action: StatusAction,
    reason: string,
  ): Promise<Date> {
    const at = this.clock.now();
    await this.connection.transaction(async (session) => {
      const outcome = await this.writeStatus(accountId, action, at, session);
      if (outcome.result === 'not_found') throw new DomainError('NOT_FOUND');
      if (outcome.result === 'conflict') throw new DomainError('ACCOUNT_STATE_CONFLICT');
      // BR-009-19: the ACTING admin must still be an active admin when the change commits. The write on
      // their own document is what makes two admins deactivating each other (or an admin being
      // deactivated while still acting) conflict, so one of the two transactions meets the other's
      // result and is refused: account administration never ends with no active admin.
      if (!(await this.users.recordAdminAction(admin.accountId, { session }))) {
        throw new DomainError('FORBIDDEN');
      }
      if (action === 'closed') await this.guards.check({ userId: accountId, by: 'admin' }, session);
      const hasReason = reason !== '';
      const eventId = await this.events.append(
        { userId: accountId, action, adminUserId: admin.accountId, hasReason, at },
        session,
      );
      // An empty note stores no text at all.
      if (hasReason) {
        await this.reasons.add({ eventId, userId: accountId, text: reason }, session);
      }
    });
    // SC-15: the action only; the account and the admin are in the history, not in the log.
    this.logger.log(`Account ${action} by an admin`);
    return at;
  }

  private writeStatus(accountId: string, action: StatusAction, at: Date, session: ClientSession) {
    if (action === 'deactivated') return this.users.deactivateAccount(accountId, { session });
    if (action === 'reactivated') return this.users.reactivateAccount(accountId, { session });
    return this.users.closeDeactivatedAccount(accountId, at, { session });
  }
}
