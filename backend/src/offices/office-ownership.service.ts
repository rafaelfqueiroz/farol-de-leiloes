// SPEC-011 BR-011-39: passing the ownership of an office. The owner asks one colleague, who has 7 days
// to accept; until then nothing changes, and the owner can cancel. All of it works in a read-only
// office (BR-011-38), so its owner can always hand it over.
//
// Every step is one transaction that takes the office's turn first (ADR-006), so that it never
// decides on what another one is changing: a removal, a leaving, an answer, a closure of either
// account. The callback may run more than once: everything in it uses the session and has no effect
// outside the database. The e-mail goes out after the commit.
import { Injectable, Logger } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { ClientSession, Connection } from 'mongoose';
import type { AccessContext } from '../access/access-context.js';
import { canonicalObjectId, isObjectIdString } from '../access/owner-filter.js';
import {
  OfficeMembershipsStore,
  type PresentMembership,
  RelationshipRefusedError,
} from '../access/relationships/office-memberships.store.js';
import { Clock } from '../common/clock/clock.js';
import { settledWithin } from '../common/clock/settled-within.js';
import { DomainError } from '../common/errors/domain-error.js';
import { logSafeError } from '../common/errors/log-safe-error.js';
import { wasNotAccepted } from '../email/contracts/mail-failure.js';
import { EmailService } from '../email/email.service.js';
import { NotificationLogService } from '../reminders/notification-log.service.js';
import { memberNow, ownerNow } from './caller-now.js';
import {
  blocksAnother,
  type OwnerRequest,
  ownerRequestEmailFrom,
  ownerRequestState,
  ownerRequestUntil,
  whyCannotReceive,
} from './domain/owner-request.js';
import { OfficeOwnerChange } from './office-owner-change.js';
import { OfficesRepository } from './offices.repository.js';

/** The most a colleague who accepts waits for the plan to leave the former owner's card (BR-012-31). */
export const PLAN_WAIT_MS = 10_000;

/** A request just made: what its e-mail needs. */
interface MadeRequest {
  readonly to: PresentMembership;
  readonly ownerName: string;
  readonly officeName: string;
}

@Injectable()
export class OfficeOwnershipService {
  private readonly logger = new Logger(OfficeOwnershipService.name);

  constructor(
    private readonly offices: OfficesRepository,
    private readonly memberships: OfficeMembershipsStore,
    private readonly ownerChange: OfficeOwnerChange,
    private readonly email: EmailService,
    private readonly deliveries: NotificationLogService,
    @InjectConnection() private readonly connection: Connection,
    private readonly clock: Clock, // AR-24
  ) {}

  /**
   * The owner asks the colleague with the membership `memberId`, who gets an e-mail. A malformed,
   * unknown or former one, one of another office and one whose account is closed are the same
   * OFFICE_MEMBER_NOT_FOUND (BR-002-12).
   *
   * The time of the e-mail is stored with the request, before it is sent, so a crash still counts it.
   * When it fails, the request stays. If the failure proves that the message was not accepted, the
   * same colleague can be asked again at once; if it may have been, it counts as one that was sent.
   */
  async request(ctx: AccessContext, memberId: string): Promise<void> {
    const { officeId, planLapsed } = ctx.requireOfficeOwner();
    if (!isObjectIdString(memberId)) throw new DomainError('OFFICE_MEMBER_NOT_FOUND');
    const id = canonicalObjectId(memberId);
    const at = this.clock.now();
    const until = ownerRequestUntil(at);
    const made = await this.connection.transaction(async (session): Promise<MadeRequest> => {
      await this.offices.takeMemberTurn(ctx, officeId, session);
      const owner = await ownerNow(this.memberships, ctx, officeId, session);
      if (owner.id === id) throw new DomainError('VALIDATION_FAILED', { fields: ['memberId'] });
      const office = await this.offices.headerOf(ctx, officeId, session);
      const present = await this.memberships.presentMembers(officeId, session);
      const to = present.find((member) => member.id === id);
      const refusal = whyCannotReceive(to);
      if (refusal !== null) throw new DomainError(refusal);
      if (!office || !to) throw new DomainError('FORBIDDEN');
      if (blocksAnother(office.ownerRequest, to, present, at)) {
        throw new DomainError('OFFICE_HANDOVER_REQUEST_OPEN');
      }
      const availableAt = ownerRequestEmailFrom(to.ownerRequestEmailAt, at);
      if (availableAt !== null) {
        throw new DomainError('OFFICE_HANDOVER_EMAIL_LIMITED', {
          availableAt: availableAt.toISOString(),
        });
      }
      const request = { to: id, by: owner.id, askedAt: at, until };
      await this.offices.putOwnerRequestEvenReadOnly(ctx, officeId, request, session);
      await this.memberships.markOwnerRequestEmail(ctx, id, at, session);
      const ownerName = present.find((member) => member.id === owner.id)?.account.name ?? '';
      return { to, ownerName, officeName: office.name };
    });
    await this.sendRequest(ctx, made, { at, until, planEnded: planLapsed });
  }

  /** The owner cancels the open request. One that is no longer open is not found. */
  async cancel(ctx: AccessContext): Promise<void> {
    const { officeId } = ctx.requireOfficeOwner();
    const at = this.clock.now();
    await this.connection.transaction(async (session) => {
      await this.offices.takeMemberTurn(ctx, officeId, session);
      await ownerNow(this.memberships, ctx, officeId, session);
      await this.openRequest(ctx, officeId, at, session);
      await this.offices.dropOwnerRequestEvenReadOnly(ctx, officeId, session);
    });
  }

  /**
   * The owner has seen how the last request ended (declined, or run out). Repeating it changes nothing,
   * and it never touches an open one, which may have been made meanwhile.
   */
  async dismiss(ctx: AccessContext): Promise<void> {
    const { officeId } = ctx.requireOfficeOwner();
    const at = this.clock.now();
    await this.connection.transaction(async (session) => {
      await this.offices.takeMemberTurn(ctx, officeId, session);
      await ownerNow(this.memberships, ctx, officeId, session);
      if ((await this.requestNow(ctx, officeId, at, session))?.state === 'open') return;
      await this.offices.dropOwnerRequestEvenReadOnly(ctx, officeId, session);
    });
  }

  /**
   * The colleague takes the office over, and the former owner becomes a member. An account that by now
   * is not active, or is an admin, is answered as on its next request.
   *
   * Once that is stored, the former owner stops paying the plan (SPEC-012 BR-012-31). It is done at once
   * and never fails the acceptance: it can take longer than the person waits, and it is tried again.
   */
  async accept(ctx: AccessContext): Promise<void> {
    const officeId = await this.answer(ctx, async ({ officeId, request, to, at }, session) => {
      const change = { officeId, from: request.by, to, by: request.by, at };
      try {
        await this.ownerChange.make(change, session);
      } catch (error) {
        if (error instanceof RelationshipRefusedError) throw new DomainError('FORBIDDEN');
        throw error;
      }
    });
    await settledWithin(this.ownerChange.settle(officeId), PLAN_WAIT_MS, false);
  }

  /** The colleague says no: nothing changes, and the owner sees it on the office's page. */
  async decline(ctx: AccessContext): Promise<void> {
    await this.answer(ctx, ({ officeId, at }, session) =>
      this.offices.declineOwnerRequestEvenReadOnly(ctx, officeId, at, session),
    );
  }

  /**
   * What accepting and declining share. It answers the office. One refusal for a request that ran out,
   * was cancelled, replaced or declined, or was made to somebody else: OFFICE_HANDOVER_REQUEST_NOT_FOUND.
   */
  private async answer(
    ctx: AccessContext,
    act: (
      open: { officeId: string; request: OwnerRequest; to: PresentMembership; at: Date },
      session: ClientSession,
    ) => Promise<void>,
  ): Promise<string> {
    const { officeId } = ctx.requireOfficeMembership();
    // BR-002-25: the support view of the account reads, and never acts for it.
    if (ctx.readOnly) throw new DomainError('FORBIDDEN');
    const at = this.clock.now();
    await this.connection.transaction(async (session) => {
      await this.offices.takeMemberTurn(ctx, officeId, session);
      const own = await memberNow(this.memberships, ctx, officeId, session);
      const { request, present } = await this.openRequest(ctx, officeId, at, session);
      const to = present.find((member) => member.id === own.id);
      if (!to || request.to !== own.id) throw new DomainError('OFFICE_HANDOVER_REQUEST_NOT_FOUND');
      await act({ officeId, request, to, at }, session);
    });
    return officeId;
  }

  private async openRequest(
    ctx: AccessContext,
    officeId: string,
    at: Date,
    session: ClientSession,
  ): Promise<{ request: OwnerRequest; present: readonly PresentMembership[] }> {
    const last = await this.requestNow(ctx, officeId, at, session);
    if (last?.state !== 'open') throw new DomainError('OFFICE_HANDOVER_REQUEST_NOT_FOUND');
    return last;
  }

  private async requestNow(ctx: AccessContext, officeId: string, at: Date, session: ClientSession) {
    const request = (await this.offices.headerOf(ctx, officeId, session))?.ownerRequest;
    if (!request) return null;
    const present = await this.memberships.presentMembers(officeId, session);
    return { request, present, state: ownerRequestState(request, present, at) };
  }

  /** BR-008-08, BR-008-33: never fails the request, which is made by now. */
  private async sendRequest(
    ctx: AccessContext,
    { to, ownerName, officeName }: MadeRequest,
    { at, until, planEnded }: { at: Date; until: Date; planEnded: boolean },
  ): Promise<void> {
    const attempt = {
      eventType: 'OFFICE_OWNERSHIP_REQUEST',
      recipient: to.account.email,
    } as const;
    let receipt: Awaited<ReturnType<EmailService['sendOwnershipRequestEmail']>>;
    try {
      receipt = await this.email.sendOwnershipRequestEmail(to.account.email, {
        ownerName,
        officeName,
        until,
        planEnded,
      });
    } catch (error) {
      // SC-15: the kind of failure only.
      this.logger.warn(`Ownership request email could not be sent (${logSafeError(error)})`);
      await this.deliveries.recordAccountEmailByJob(to.accountId, {
        ...attempt,
        success: false,
        error,
      });
      if (!wasNotAccepted(error)) return; // BR-011-39: it may arrive, so it counts
      await this.memberships.clearOwnerRequestEmail(ctx, to.id, at).catch((failure: unknown) => {
        // It then counts for its 24 hours, as after a crash.
        this.logger.warn(`Ownership request email still counted (${logSafeError(failure)})`);
      });
      return;
    }
    await this.deliveries.recordAccountEmailByJob(to.accountId, {
      ...attempt,
      success: true,
      senderMessageId: receipt.messageId,
    });
  }
}
