// SPEC-011 BR-011-43: the operator passes the ownership of an office to another of its members, also of
// an office with no owner. It is the change made inside the product (`OfficeOwnerChange`), and what may
// refuse it are the product's own rules. The decisions and the words are in pass-ownership.ts.
//
// With a code, everything is read again inside the transaction that took the office's turn (ADR-006),
// and the code, which is of everything the person read, is computed again: another one means that some of
// it changed since, and nothing is written. Whatever ends the callback early must throw, so that the turn
// is not kept either.
//
// The code is not compared for somebody who is already the owner. That is harmless: nothing passes and
// nothing is recorded. All that can follow is the release of a former owner that is already owed, which
// the platform repeats every 10 minutes with no code at all. So the command of a change can be run again
// to finish it, although its code is out of date by then.
import { Injectable, Logger } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { ClientSession, Connection } from 'mongoose';
import {
  OfficeMembershipsStore,
  RelationshipRefusedError,
} from '../../access/relationships/office-memberships.store.js';
import { Clock } from '../../common/clock/clock.js';
import { UsersService } from '../../users/users.service.js';
import { OfficeOwnerChange } from '../office-owner-change.js';
import { type OfficeForOperator, OfficesRepository, OPERATOR } from '../offices.repository.js';
import {
  alreadyOwnerText,
  codeOf,
  EXIT,
  type ExitCode,
  outlookText,
  passedText,
  type PassOwnershipRequest,
  type Refusal,
  refusalText,
  releasedText,
  RELEASING_TEXT,
  type Standing,
  standingOf,
} from './pass-ownership.js';

/** Who takes over which office. */
interface Target {
  readonly officeId: string;
  readonly accountId: string;
}

/** Ends the transaction with nothing written. */
class NothingToWrite extends Error {
  constructor(readonly why: Refusal | Standing) {
    super('Nothing was written');
  }
}

@Injectable()
export class PassOwnershipCommand {
  private readonly logger = new Logger(PassOwnershipCommand.name);

  constructor(
    private readonly users: UsersService,
    private readonly memberships: OfficeMembershipsStore,
    private readonly offices: OfficesRepository,
    private readonly ownerChange: OfficeOwnerChange,
    @InjectConnection() private readonly connection: Connection,
    private readonly clock: Clock, // AR-24
  ) {}

  /** `print` gets what the person reads, which has names (SC-15): never the Logger. */
  async run(request: PassOwnershipRequest, print: (text: string) => void): Promise<ExitCode> {
    const { email, officeId, code } = request;
    const refuse = (refusal: Refusal): ExitCode => {
      this.logger.warn(`offices:pass-ownership: refused, ${refusal}`);
      print(refusalText(refusal));
      return EXIT.refused;
    };

    const account = await this.users.findByEmail(email);
    if (!account) return refuse('ACCOUNT_NOT_FOUND');
    const accountId = account._id.toHexString();
    // BR-011-04: at most one, by a unique index. --office only says which one is meant.
    const membership = await this.memberships.activeMembershipOf(accountId);
    if (!membership || (officeId ?? membership.officeId) !== membership.officeId) {
      return refuse('OFFICE_MEMBER_NOT_FOUND');
    }
    const target = { officeId: membership.officeId, accountId };

    if (code === undefined) {
      const standing = await this.look(target);
      if (typeof standing === 'string') return refuse(standing);
      const plan = await this.ownerChange.outlook(target.officeId);
      this.logger.log(`offices:pass-ownership: dry run, office ${target.officeId}`);
      print(outlookText(standing, plan)); // last: it ends with the code
      return EXIT.done;
    }

    const { made, standing } = await this.change(target, code);
    if (typeof standing === 'string') return refuse(standing);
    const { office, owner, to } = standing;
    if (made) {
      const from = owner?.id ?? 'none';
      this.logger.log(
        `offices:pass-ownership: passed, office ${office.id}, from ${from} to ${to.id}`,
      );
      print(passedText(standing));
    } else {
      this.logger.log(`offices:pass-ownership: already the owner, office ${office.id}`);
      const { releaseOwed } = await this.ownerChange.outlook(office.id);
      print(alreadyOwnerText(standing, releaseOwed ? 'release' : 'nothing'));
      if (!releaseOwed) return EXIT.done;
    }
    return this.release(office.id, print);
  }

  /** The dry run: only reads. */
  private async look(target: Target): Promise<Standing | Refusal> {
    // The turns are read first: a change between the two reads makes the code wrong, never right.
    const office = await this.offices.forOperatorAcrossOwners(target.officeId);
    const standing = await this.standing(target, office);
    if (typeof standing === 'string' || standing.alreadyOwner) return standing;
    // The change asks the same with a write (OfficeOwnerChange.make).
    return (await this.users.mayHaveRelationship(target.accountId)) ? standing : 'ADMIN_ACCOUNT';
  }

  private async change(
    target: Target,
    code: string,
  ): Promise<{ made: boolean; standing: Standing | Refusal }> {
    const at = this.clock.now();
    // Just before the transaction, because the port reads the plan with no session. That instant is
    // enough: the plan decides nothing here. It is in the code so that the person knows what they stop,
    // and the release asks the provider again for what is really left (BR-012-31). In the same way the
    // accounts are read inside the transaction, but only the one that takes over is written by it: the
    // state of the present owner's can still change in the milliseconds until the commit.
    const plan = await this.ownerChange.outlook(target.officeId);
    try {
      const standing = await this.connection.transaction(async (session) => {
        const office = await this.offices.takeMemberTurnForOperatorAcrossOwners(
          target.officeId,
          session,
        );
        const found = await this.standing(target, office, session);
        if (typeof found === 'string' || found.alreadyOwner) throw new NothingToWrite(found);
        if (codeOf(found, plan) !== code) throw new NothingToWrite('CODE_OUT_OF_DATE');
        const from = found.owner?.id ?? null;
        await this.ownerChange.make(
          { officeId: target.officeId, from, to: found.to, by: OPERATOR, at },
          session,
        );
        return found;
      });
      return { made: true, standing };
    } catch (error) {
      if (error instanceof NothingToWrite) return { made: false, standing: error.why };
      // BR-002-21. `standing` has just found the account active, so it is an admin.
      if (error instanceof RelationshipRefusedError) {
        return { made: false, standing: 'ADMIN_ACCOUNT' };
      }
      throw error;
    }
  }

  private async standing(
    { officeId, accountId }: Target,
    office: OfficeForOperator | null,
    session?: ClientSession,
  ): Promise<Standing | Refusal> {
    const members = await this.memberships.activeMembersOf(officeId, session);
    const accounts = await this.users.memberFactsOf(
      members.map((member) => member.accountId ?? ''),
      session,
    );
    return standingOf({ office, members, accounts, accountId, now: this.clock.now() });
  }

  /** BR-012-31, after the commit. It waits for as long as the payment provider takes. */
  private async release(officeId: string, print: (text: string) => void): Promise<ExitCode> {
    print(RELEASING_TEXT);
    const finished = await this.ownerChange.settle(officeId);
    if (finished) this.logger.log(`offices:pass-ownership: released, office ${officeId}`);
    else this.logger.warn(`offices:pass-ownership: release still owed, office ${officeId}`);
    print(releasedText(finished));
    return finished ? EXIT.done : EXIT.releaseOwed;
  }
}
