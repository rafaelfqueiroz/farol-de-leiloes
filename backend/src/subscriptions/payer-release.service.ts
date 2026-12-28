// SPEC-012 BR-012-31, SPEC-011 BR-011-39 (ADR-005): when an office passes to another owner, the former
// one stops paying its plan. That is owed from the instant of the change: a mark on every subscription of
// the office, written in the same transaction. It is owed again when a request of the former owner reached
// the provider after the change (SubscriptionsBillingService): a newer mark, and the same release undoes
// it. The release works on each marked record, in four steps:
//
//   1. a plan in effect stops renewing at the end of the paid period, a scheduled change is dropped, and
//      the invoice of an upgrade that was not paid is voided;
//   2. a checkout still open is closed at the provider and its record removed;
//   3. every payment method is detached from the customer, for good, and the present owner's name, e-mail
//      and account id take the place of the former one's. While this is owed the new owner cannot add one
//      (SubscriptionsBillingService), so whatever is there is the former owner's, whatever its date. The
//      accepted exception (ADR-005): after a late request, one the new owner had added and not used;
//   4. the record says that nobody pays, and that nothing is owed.
//
// Steps 1 and 3 ask only for what a fresh read of the provider shows is left, and step 4 comes only when
// one shows nothing. So every step can be repeated, and a run that stops anywhere loses nothing: the mark
// is still there, and the next run (SubscriptionsReconcileJob, every 10 minutes) goes on. Step 3 is what
// protects the former owner, because a detached method can never be charged again, so it is done also when
// step 1 fails.
//
// A card must not slip in between two records of an office: every run cleans every customer the office
// has, and step 4 waits until no checkout of the office is left, since closing one says nothing of the
// customer. So the run that finishes last has just seen every customer with nothing on it.
//
// Two runs never work on a record at once: each holds a lease of the record, and looks at it again before
// every write to the provider. A run that lost it, or whose mark was replaced by a newer one, stops there.
// SC-15: ids, steps and stable codes only in the logs.
import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { captureException } from '@sentry/nestjs';
import type { ClientSession } from 'mongoose';
import { Clock } from '../common/clock/clock.js';
import { logSafeError } from '../common/errors/log-safe-error.js';
import type {
  OfficeMembersSource,
  PresentOwner,
} from '../offices/contracts/office-members.source.js';
import type {
  OfficeOwnerChangeListener,
  OfficePlanOutlook,
} from '../offices/contracts/office-owner-change.listener.js';
import { OfficeOwnerChangeRegistry } from '../offices/office-owner-change.registry.js';
import { PaymentGateway } from '../payments/payment-gateway.js';
import { classifyOpenCheckout } from './domain/checkout-guard.js';
import {
  isLive,
  isNothingLeft,
  isOverdue,
  isStoredCopyBehind,
  leftToRelease,
  type ReleaseWork,
} from './domain/payer-release.js';
import { planOutlook } from './domain/plan-outlook.js';
import { OFFICE_MEMBERS_SOURCE } from './ports/office-members.source.js';
import type { StoredSubscription } from './stored-subscription.js';
import { SubscriptionsRepository } from './subscriptions.repository.js';
import { SubscriptionsService } from './subscriptions.service.js';

/** How the repair is named in jobexecutions, in the logs and in Sentry. */
export const PAYER_RELEASE_JOB = 'subscriptions-payer-release';

/**
 * How long a run holds a record from its last look at it. Longer than any one call that writes to the
 * provider can last: at most three requests of STRIPE_WORST_CASE_MS each. A spec holds the two together.
 * The reads between two looks may take longer. Then another run may take the record over, and this one
 * stops at its next look, before it writes.
 */
export const RELEASE_LEASE_MS = 2 * 60 * 1000;
/** Reads in one run: a checkout, the work, what the provider left behind, and the one that confirms. */
const MAX_PASSES = 5;
/** An office whose mark is replaced by a newer one during a run is released for that one too. */
const MAX_ROUNDS = 4;
/**
 * A checkout that the transaction of the change could not see was stored while it was open. A
 * transaction lives for one minute at most.
 */
const STRAY_CHECKOUT_MS = 2 * 60 * 1000;
/** Bounds one repair, in offices. The ones that failed last come last, so they keep nobody waiting. */
export const RELEASE_BATCH_SIZE = 100;

/** How many of an office's latest subscriptions say how its plan stands, as on the plan page. */
const OUTLOOK_SUBSCRIPTIONS = 20;

/** The run no longer holds the record, or a newer mark replaced its own: it stops. Not a failure. */
class ReleaseOvertakenError extends Error {}

/** What keeps a release from finishing, as a stable code (SC-15). */
class ReleaseNotFinishedError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'ReleaseNotFinishedError';
  }
}

/** Its name is all that Sentry shows of it (AR-47). */
class PayerReleaseOverdueError extends Error {
  override readonly name = 'PayerReleaseOverdueError';
}

/** One run over one record. */
interface Run {
  readonly id: string;
  readonly token: string;
  /** The mark it works for. */
  readonly since: Date;
}

/** A checkout of the office is still owed: this record is finished after it. Not a failure. */
class CheckoutFirstError extends Error {}

/** What is left on one customer; the first is the record's own, with its subscription. */
interface Part {
  readonly customerId: string | null;
  readonly work: ReleaseWork;
}

/** What a read of the provider shows. */
interface Left {
  readonly parts: readonly Part[];
  /** Our own record does not say yet what the provider does. */
  readonly behind: boolean;
  /** Why the subscription, its invoices or a customer could not be read; undefined when all were. */
  readonly unread: unknown;
}

/** One write to the provider, after a look at the lease; its failure does not stop the next one. */
type Step = (act: () => Promise<unknown>) => Promise<void>;

/** A checkout that is no subscription yet. */
const isCheckout = ({ stripeSubscriptionId }: StoredSubscription) => stripeSubscriptionId === null;

export interface ReleaseRepair {
  /** Offices whose release was owed and is finished. */
  readonly finished: number;
  /** Offices whose release is still owed. */
  readonly owed: number;
}

@Injectable()
export class PayerReleaseService implements OfficeOwnerChangeListener {
  private readonly logger = new Logger(PayerReleaseService.name);

  constructor(
    registry: OfficeOwnerChangeRegistry,
    private readonly subscriptions: SubscriptionsRepository,
    private readonly sync: SubscriptionsService,
    private readonly gateway: PaymentGateway, // AR-10
    @Inject(OFFICE_MEMBERS_SOURCE) private readonly members: OfficeMembersSource,
    private readonly clock: Clock, // AR-24
  ) {
    registry.register(this);
  }

  async outlook(officeId: string): Promise<OfficePlanOutlook> {
    const recent = await this.subscriptions.findRecentForOffice(officeId, OUTLOOK_SUBSCRIPTIONS);
    const owed = await this.subscriptions.findReleaseOwed(officeId);
    return { ...planOutlook(recent), releaseOwed: owed.length > 0 };
  }

  /**
   * The instant tells this change from any other of the office, and says since when the release is owed.
   * It says nothing of whose a payment method is.
   */
  async ownerChanging(officeId: string, session: ClientSession): Promise<void> {
    await this.subscriptions.markReleaseOwed(officeId, this.clock.now(), session);
  }

  /** Releases the former payer of the office, now. Never throws; true when nothing is owed any more. */
  async ownerChanged(officeId: string): Promise<boolean> {
    try {
      const tried = new Set<string>();
      const waiting = new Set<string>();
      for (let round = 0; round < MAX_ROUNDS; round += 1) {
        // Read again each time: a run may mark one more record, or meet a newer mark.
        const owed = await this.subscriptions.findReleaseOwed(officeId);
        if (owed.length === 0) return true;
        const checkoutOwed = owed.some(isCheckout);
        const next = owed.filter(({ id }) => !tried.has(id) && !(checkoutOwed && waiting.has(id)));
        if (next.length === 0) return false;
        for (const { id } of next) {
          const outcome = await this.release(id);
          if (outcome === 'tried') tried.add(id);
          if (outcome === 'waits') waiting.add(id);
        }
      }
      return (await this.subscriptions.findReleaseOwed(officeId)).length === 0;
    } catch (error) {
      // The mark is stored, so the repair finds it.
      this.logger.warn(`Payer release of office ${officeId} stopped: ${logSafeError(error)}`);
      return false;
    }
  }

  async anyOwed(): Promise<boolean> {
    return (await this.subscriptions.findOfficesOwingRelease(1)).length > 0;
  }

  /** Tries again every release that is owed. It begins no office after `until`. */
  async repair(until: Date): Promise<ReleaseRepair> {
    let finished = 0;
    let owed = 0;
    for (const officeId of await this.subscriptions.findOfficesOwingRelease(RELEASE_BATCH_SIZE)) {
      const inTime = this.clock.now().getTime() < until.getTime();
      if (inTime && (await this.ownerChanged(officeId))) finished += 1;
      else owed += 1;
    }
    return { finished, owed };
  }

  /** One run over one record: whether it is worth another one now. */
  private async release(id: string): Promise<'tried' | 'overtaken' | 'waits'> {
    const token = randomUUID();
    const record = await this.subscriptions.takeReleaseLease(
      id,
      token,
      this.clock.now(),
      this.leaseEnd(),
    );
    // Somebody else is releasing it, or it is done.
    if (record === null || record.releaseOwedSince === null) return 'tried';
    const run: Run = { id, token, since: record.releaseOwedSince };
    try {
      await this.carryOut(run, record);
      return 'tried';
    } catch (error) {
      if (error instanceof ReleaseOvertakenError) return 'overtaken';
      if (error instanceof CheckoutFirstError) return 'waits';
      this.report(run, error);
      // Without it (our own database away) the office only keeps its place in the repair.
      await this.subscriptions
        .markReleaseFailed(id, run.since, this.clock.now())
        .catch(() => undefined);
      return 'tried';
    } finally {
      // Without it the lease ends by itself.
      await this.subscriptions.returnReleaseLease(id, token).catch(() => undefined);
    }
  }

  private async carryOut(run: Run, leased: StoredSubscription): Promise<void> {
    const officeId = leased.officeId ?? '';
    // Read after the mark, so it is the owner of now, or a newer change overtakes this run.
    const owner = await this.members.presentOwner(officeId);
    await this.look(run);
    await this.subscriptions.markStrayReleaseOwed(
      officeId,
      owner?.accountId ?? null,
      run.since,
      new Date(run.since.getTime() + STRAY_CHECKOUT_MS),
    );

    let failure: unknown;
    for (let pass = 1; ; pass += 1) {
      const record = await this.subscriptions.findById(run.id);
      if (record === null) return; // a checkout the provider told us meanwhile that expired
      if (record.stripeSubscriptionId === null) {
        // Step 2. One that was paid in that instant is a subscription now, and goes on with step 1.
        if (pass === MAX_PASSES) throw new ReleaseNotFinishedError('CHECKOUT_NOT_READ');
        if (await this.closeCheckout(run, record)) return;
        continue;
      }
      const customerIds = await this.subscriptions.findCustomerIdsOfOffice(officeId);
      const left = await this.whatIsLeft(record, customerIds, owner?.accountId ?? null);
      const hopeless = left.parts.some(({ work }) => work.legacySource)
        ? new ReleaseNotFinishedError('LEGACY_SOURCE') // only a person can remove it
        : left.unread;
      if (hopeless !== undefined) {
        await this.doWhatIsLeft(run, record, left, owner);
        throw hopeless;
      }
      if (left.parts.every(({ work }) => isNothingLeft(work)) && !left.behind) break;
      if (pass === MAX_PASSES) throw failure ?? new ReleaseNotFinishedError('NOT_CONFIRMED');
      failure = await this.doWhatIsLeft(run, record, left, owner);
    }

    if ((await this.subscriptions.findReleaseOwed(officeId)).some(isCheckout)) {
      throw new CheckoutFirstError();
    }
    // Step 4. After a newer mark this matches nothing, and that one stays owed.
    if (!(await this.subscriptions.finishRelease(run.id, run.token, run.since))) {
      throw new ReleaseOvertakenError();
    }
    this.logger.log(`Subscription ${run.id}: the former payer was released (BR-012-31)`);
  }

  /**
   * What the provider still shows of the former payer. The subscription, its invoices and the customer
   * are read apart: one that cannot be read does not keep the part of the others from being done, and the
   * release stays owed.
   */
  private async whatIsLeft(
    { stripeSubscriptionId, stripeCustomerId, ...record }: StoredSubscription,
    customerIds: readonly string[],
    ownerId: string | null,
  ): Promise<Left> {
    let unread: unknown;
    const read = async <T>(id: string | null, ask: (id: string) => Promise<T>) => {
      try {
        return id === null ? null : await ask(id);
      } catch (error) {
        unread ??= error;
        return null;
      }
    };
    const subscription = await read(stripeSubscriptionId, (id) =>
      this.gateway.retrieveSubscription(id),
    );
    // Its first payment is being decided: it becomes a plan in effect, or nothing.
    if (subscription?.status === 'incomplete') {
      throw new ReleaseNotFinishedError('CHECKOUT_UNDER_WAY');
    }
    const openInvoices =
      subscription !== null && isLive(subscription)
        ? await read(stripeSubscriptionId, (id) => this.gateway.listOpenInvoices(id))
        : null;
    const partOf = async (customerId: string | null, own: boolean): Promise<Part> => ({
      customerId,
      work: leftToRelease({
        subscription: own ? subscription : null,
        openInvoices: own ? (openInvoices ?? []) : [],
        customer: await read(customerId, (id) => this.gateway.retrieveCustomer(id)),
        ownerId,
      }),
    });
    const parts = [await partOf(stripeCustomerId, true)];
    for (const id of customerIds) if (id !== stripeCustomerId) parts.push(await partOf(id, false));
    return {
      unread,
      behind: subscription !== null && isStoredCopyBehind(record, subscription),
      parts,
    };
  }

  /**
   * Step 2: true when nothing of the record is left. False when the buyer paid it meanwhile: it was then
   * read through the normal sync. A creation still under way is never removed: its request looks at the
   * mark before it stores the session, and closes it itself.
   */
  private async closeCheckout(run: Run, record: StoredSubscription): Promise<boolean> {
    const open = classifyOpenCheckout(record, this.clock.now());
    if (open.state === 'in_flight') throw new ReleaseNotFinishedError('CHECKOUT_UNDER_WAY');
    if (open.state === 'replaceable') {
      const { checkoutSessionId } = open;
      await this.look(run);
      await this.gateway.expireCheckoutSession(checkoutSessionId);
      const session = await this.gateway.retrieveCheckoutSession(checkoutSessionId);
      if (session.state === 'complete' && session.subscriptionId !== null) {
        await this.sync.recoverCheckout(record.id, session.subscriptionId);
        return false;
      }
      if (session.state !== 'expired') throw new ReleaseNotFinishedError('CHECKOUT_NOT_CLOSED');
    }
    await this.look(run);
    await this.subscriptions.deletePendingById(record.id);
    return true;
  }

  /**
   * Steps 1 and 3, in this order. A call that fails does not stop the next ones: the renewal that could
   * not be stopped has no card to charge once that is gone. Answers the first failure; the next read says
   * what is really left.
   */
  private async doWhatIsLeft(
    run: Run,
    { id, stripeSubscriptionId }: StoredSubscription,
    { parts, behind }: Left,
    owner: PresentOwner | null,
  ): Promise<unknown> {
    let failure: unknown;
    const step = async (act: () => Promise<unknown>) => {
      await this.look(run);
      try {
        await act();
      } catch (error) {
        failure ??= error;
      }
    };
    for (const { customerId, work } of parts) {
      if (stripeSubscriptionId !== null) await this.stopCharging(stripeSubscriptionId, work, step);
      if (customerId !== null) await this.cleanCustomer(customerId, work, owner, step);
    }
    // Our record must say what the provider does now: the plan page and the next request read it.
    if (behind || parts.some(({ work }) => work.stopRenewal))
      await step(() => this.sync.refresh(id));
    return failure;
  }

  /** Step 1. */
  private async stopCharging(subscriptionId: string, work: ReleaseWork, step: Step): Promise<void> {
    if (work.stopRenewal) {
      // The provider refuses to stop a subscription that a schedule still manages. A key that repeats
      // would answer what an earlier attempt answered, so each of these two calls has its own.
      await step(() =>
        this.gateway.releaseScheduledChange(subscriptionId, `release:${randomUUID()}`),
      );
      await step(() =>
        this.gateway.setCancelAtPeriodEnd({
          subscriptionId,
          cancel: true,
          idempotencyKey: `release:${randomUUID()}`,
        }),
      );
    }
    for (const invoiceId of work.voidInvoices) {
      await step(() => this.gateway.voidInvoice(invoiceId));
    }
    if (work.clearSubscriptionDefault) {
      await step(() => this.gateway.clearSubscriptionPaymentMethod(subscriptionId));
    }
  }

  /** Step 3. */
  private async cleanCustomer(
    customerId: string,
    work: ReleaseWork,
    owner: PresentOwner | null,
    step: Step,
  ): Promise<void> {
    for (const methodId of work.detach) {
      await step(() => this.gateway.detachPaymentMethod(methodId));
    }
    if (work.clearCustomerDefault) {
      await step(() => this.gateway.updateCustomer(customerId, { defaultPaymentMethodId: null }));
    }
    if (work.writeOwner)
      await step(() => this.gateway.updateCustomer(customerId, { holder: owner }));
  }

  /** Before every write: the lease is ours and so is the mark. The lease then lasts longer. */
  private async look({ id, token, since }: Run): Promise<void> {
    if (!(await this.subscriptions.keepReleaseLease(id, token, since, this.leaseEnd()))) {
      throw new ReleaseOvertakenError();
    }
  }

  private leaseEnd(): Date {
    return new Date(this.clock.now().getTime() + RELEASE_LEASE_MS);
  }

  /**
   * A release that did not finish is tried again, so it is a warning; after one hour a renewal may have
   * been charged to the former owner, so somebody must look: an error, also in Sentry (AR-47).
   */
  private report({ id, since }: Run, error: unknown): void {
    const code = logSafeError(error);
    const text = `Subscription ${id}: the release of the former payer is not finished: ${code}`;
    if (!isOverdue(since, this.clock.now())) {
      this.logger.warn(text);
      return;
    }
    this.logger.error(`${text}. Owed since ${since.toISOString()} (runbook stripe-billing.md)`);
    // Our own error: the provider's may carry what a person typed (SC-15).
    captureException(new PayerReleaseOverdueError(code), { tags: { jobName: PAYER_RELEASE_JOB } });
  }
}
