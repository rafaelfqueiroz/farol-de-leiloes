// SPEC-012 BR-012-31: an office whose plan is paid at the (fake) provider, on a real MongoDB, and what
// can go wrong while its former owner is released: the process that dies or the provider that fails at
// any call or write, a run that is slow, and requests that cross the change. The services are the real
// ones; who owns the office is a fake (TS-03), changed inside the same transaction that owes the release.
import { getConnectionToken, MongooseModule } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { type Connection, type mongo, Types } from 'mongoose';
import type { AccessContext } from '../../src/access/access-context.js';
import type { OwnerCounterRepository } from '../../src/access/owner-counter.repository.js';
import { applyMongooseDefaults } from '../../src/common/mongo/query-safety.js';
import type { JobExecutionService } from '../../src/common/services/job-execution.service.js';
import type { SchedulerConfig } from '../../src/config/scheduler.config.js';
import type { CouponsService } from '../../src/coupons/coupons.service.js';
import { createSubscriptionIndexes } from '../../src/migrations/0006-subscription-indexes.migration.js';
import { createBillingIndexes } from '../../src/migrations/0007-billing-indexes.migration.js';
import { OfficeOwnerChangeRegistry } from '../../src/offices/office-owner-change.registry.js';
import type { PlansService } from '../../src/plans/plans.service.js';
import { JourneySlotsService } from '../../src/subscriptions/journey-slots.service.js';
import { PayerReleaseService } from '../../src/subscriptions/payer-release.service.js';
import { PaymentEventsRepository } from '../../src/subscriptions/payment-events.repository.js';
import {
  PaymentEventEntity,
  PaymentEventSchema,
} from '../../src/subscriptions/schemas/payment-event.schema.js';
import {
  SubscriptionEntity,
  SubscriptionSchema,
} from '../../src/subscriptions/schemas/subscription.schema.js';
import type { StoredSubscription } from '../../src/subscriptions/stored-subscription.js';
import { SubscriptionsBillingService } from '../../src/subscriptions/subscriptions-billing.service.js';
import { SubscriptionsReconcileJob } from '../../src/subscriptions/subscriptions-reconcile.job.js';
import { SubscriptionsRepository } from '../../src/subscriptions/subscriptions.repository.js';
import { SubscriptionsService } from '../../src/subscriptions/subscriptions.service.js';
import { aPlan } from '../builders/plan.builder.js';
import { aProviderSubscription } from '../builders/provider-subscription.builder.js';
import { anAccessContext } from '../fakes/fake-access-sources.js';
import { DAY, FakeClock, MINUTE } from '../fakes/fake-clock.js';
import { FakeCoupons } from '../fakes/fake-coupons.js';
import { FakeOfficeMembers } from '../fakes/fake-office-members.js';
import { FakeOfficeProvisioner } from '../fakes/fake-office-provisioner.js';
import { FakeOwnerCounters } from '../fakes/fake-owner-counters.js';
import { FakePaymentFailedNotifier } from '../fakes/fake-payment-failed-notifier.js';
import { FakePaymentGateway } from '../fakes/fake-payment-gateway.js';
import { InMemoryPlans } from '../fakes/in-memory-plans.js';
import type { TestDatabase } from './test-database.js';
import { testBusinessConfig, testConfigService } from './test-env.js';

/** When the office changes hands, unless a spec moves the clock first. */
export const NOW = new Date('2099-03-10T12:00:00.000Z');
const plan = (limit: number, id: string) =>
  aPlan({
    id,
    code: `escritorio-${limit}`,
    activeJourneyLimit: limit,
    stripePriceId: `price_${limit}`,
  });
export const PLAN_2 = plan(2, '64b7f0000000000000000a02');
export const PLAN_5 = plan(5, '64b7f0000000000000000a05');
export const PLAN_10 = plan(10, '64b7f0000000000000000a10');

/** Three accounts. Ana buys the plan and passes the office on. */
export const ANA = '64b7f0000000000000000b01';
export const BIA = '64b7f0000000000000000b02';
export const CAIO = '64b7f0000000000000000b03';

/** Something every run of a release passes through: a call to the provider, or a read or write of ours. */
type Point = string;

/**
 * Stops one piece of work at one point. `dies`: nothing after that point ever runs, not even a `finally`,
 * as when the process is killed. `fails`: that call throws, after its effect when it is an `after`.
 */
export class Interruption {
  readonly points: Point[] = [];
  private target: { index: number; how: 'dies' | 'fails' } | undefined;
  private reach: () => void = () => undefined;
  /** Settles when the point was reached. */
  reached: Promise<void> = Promise.resolve();

  stopAt(index: number, how: 'dies' | 'fails'): void {
    this.points.length = 0;
    this.target = { index, how };
    this.reached = new Promise((resolve) => (this.reach = resolve));
  }

  async pass(point: Point): Promise<void> {
    const index = this.points.push(point) - 1;
    if (this.target?.index !== index) return;
    const { how } = this.target;
    this.target = undefined;
    this.reach();
    if (how === 'fails') throw new Error('injected');
    await new Promise(() => undefined);
  }
}

/** Holds one call at a point until the spec lets it go. */
export class Hold {
  private open: () => void = () => undefined;
  private arrive: () => void = () => undefined;
  private readonly opened = new Promise<void>((resolve) => (this.open = resolve));
  /** Settles when the call is there. */
  readonly arrived = new Promise<void>((resolve) => (this.arrive = resolve));
  private used = false;

  constructor(private readonly point: Point) {}

  async pass(point: Point): Promise<void> {
    if (this.used || point !== this.point) return;
    this.used = true;
    this.arrive();
    await this.opened;
  }

  letGo(): void {
    this.open();
  }
}

/** The repository, with every call reported to `pass` before and after it. */
function watched<T extends object>(target: T, pass: (point: Point) => Promise<void>): T {
  return new Proxy(target, {
    get(object, name) {
      const member: unknown = Reflect.get(object, name);
      if (typeof member !== 'function') return member;
      return async (...args: unknown[]) => {
        await pass(`before ${String(name)}`);
        const answer: unknown = await Reflect.apply(member, object, args);
        await pass(`after ${String(name)}`);
        return answer;
      };
    },
  });
}

export async function payerReleaseHarness(db: TestDatabase) {
  applyMongooseDefaults();
  const moduleRef = await Test.createTestingModule({
    imports: [
      MongooseModule.forRoot(db.uri, { autoIndex: false }),
      MongooseModule.forFeature([
        { name: SubscriptionEntity.name, schema: SubscriptionSchema },
        { name: PaymentEventEntity.name, schema: PaymentEventSchema },
      ]),
    ],
    providers: [SubscriptionsRepository, PaymentEventsRepository],
  }).compile();
  const connection = moduleRef.get<Connection>(getConnectionToken());
  if (!connection.db) throw new Error('connection has no db');
  await createSubscriptionIndexes(connection.db);
  await createBillingIndexes(connection.db);
  const repository = moduleRef.get(SubscriptionsRepository);
  const events = moduleRef.get(PaymentEventsRepository);
  const rows: mongo.Collection = connection.collection('subscriptions');

  /** A new office and a new provider for one scenario: nothing is shared but the database. */
  function scenario() {
    const officeId = new Types.ObjectId().toHexString();
    const clock = new FakeClock(NOW);
    const gateway = new FakePaymentGateway();
    const members = new FakeOfficeMembers().owns(officeId, ANA);
    const listeners: { pass(point: Point): Promise<void> }[] = [];
    const pass = async (point: Point) => {
      for (const listener of listeners) await listener.pass(point);
    };
    gateway.onCall = (moment, call) => pass(`${moment} ${call}`);
    const plans = new InMemoryPlans([PLAN_2, PLAN_5, PLAN_10]) as unknown as PlansService;
    for (const sold of [PLAN_2, PLAN_5, PLAN_10]) gateway.listsPlan(sold);
    const provisioner = new FakeOfficeProvisioner();
    const sync = new SubscriptionsService(
      repository,
      events,
      plans,
      gateway,
      clock,
      provisioner,
      new FakePaymentFailedNotifier(),
      testBusinessConfig(),
    );
    /** Another process of the API. Its reads and writes are watched only when it asks for it. */
    const newProcess = (subscriptions = repository) => {
      const release = new PayerReleaseService(
        new OfficeOwnerChangeRegistry(),
        subscriptions,
        sync,
        gateway,
        members,
        clock,
      );
      const billing = new SubscriptionsBillingService(
        subscriptions,
        sync,
        plans,
        new FakeCoupons() as unknown as CouponsService,
        new JourneySlotsService(
          subscriptions,
          new FakeOwnerCounters() as unknown as OwnerCounterRepository,
        ),
        gateway,
        clock,
        provisioner,
        testBusinessConfig(),
        testConfigService({ FRONTEND_URL: 'https://app.example.test' }),
        members,
        release,
      );
      return { release, billing };
    };
    const { release, billing } = newProcess();
    const runs: string[] = [];
    const job = new SubscriptionsReconcileJob(
      repository,
      sync,
      billing,
      events,
      {
        recordExecution: (name: string) => Promise.resolve(runs.push(`${name} ok`)),
        recordFailure: (name: string, _mode: string, code: string) =>
          Promise.resolve(runs.push(`${name} ${code}`)),
      } as unknown as JobExecutionService,
      clock,
      { subscriptionsReconcile: { enabled: true } } as unknown as SchedulerConfig,
      release,
    );

    const buyerOf = (accountId: string) => ({
      name: 'Titular Teste',
      email: `${accountId}@example.test`,
    });

    let counter = 0;
    /**
     * Ana's plan, active since `paidDaysAgo`, paid with her card, which is the subscription's own
     * default as the provider's checkout leaves it, on a customer that is hers.
     */
    async function subscribed(
      over: Parameters<typeof aProviderSubscription>[0] = {},
      { paidDaysAgo = 9, customerId = `cus_${officeId}` } = {},
    ): Promise<{ id: string; providerId: string; customerId: string }> {
      counter += 1;
      const start = new Date(clock.now().getTime() - paidDaysAgo * DAY);
      const providerId = `sub_${officeId}_${counter}`;
      const pending = await repository.createPending({
        buyerUserId: ANA,
        planId: PLAN_5.id,
        planCode: PLAN_5.code,
        activeJourneyLimit: 5,
        officeId,
      });
      if (!gateway.hasCustomer(customerId)) {
        gateway.addCustomer(customerId, {
          holder: { accountId: ANA, ...buyerOf(ANA) },
        });
        gateway.addPaymentMethod(customerId, { id: `pm_ana_${customerId}`, createdAt: start });
      }
      gateway.setSubscription(
        aProviderSubscription({
          id: providerId,
          customerId,
          subscriptionRef: pending.id,
          priceId: 'price_5',
          currentPeriodStart: start,
          currentPeriodEnd: new Date(start.getTime() + 30 * DAY),
          firstInvoicePaidAt: start,
          defaultPaymentMethodId: `pm_ana_${customerId}`,
          ...over,
        }),
      );
      await sync.recoverCheckout(pending.id, providerId);
      return { id: pending.id, providerId, customerId };
    }

    const as = (accountId: string): Promise<AccessContext> =>
      anAccessContext(accountId, {
        memberships: [{ officeId, role: 'owner' }],
        officePlans: {
          [officeId]: { advisorPlanActive: true, readOnly: false, entitlements: ['advisor'] },
        },
      });
    return {
      officeId,
      clock,
      gateway,
      members,
      sync,
      release,
      billing,
      job,
      /** What was recorded in jobexecutions. */
      runs,
      listeners,
      subscribed,
      as,
      /** A process whose every read and write of ours passes through the listeners too. */
      watchedProcess: () => newProcess(watched(repository, pass)),
      /** The office passes to this account: the change of owner, and what it owes, in one transaction. */
      async passTo(accountId: string | null): Promise<void> {
        await connection.transaction(async (session) => {
          await release.ownerChanging(officeId, session);
        });
        members.owns(officeId, accountId);
      },
      checkout: async (accountId: string, planCode = PLAN_5.code) =>
        billing.checkout(await as(accountId), buyerOf(accountId), { planCode }),
      undo: async (accountId: string) => billing.undoCancel(await as(accountId)),
      portal: async (accountId: string) => billing.billingPortal(await as(accountId)),
      cancel: async (accountId: string) => billing.cancel(await as(accountId)),
      view: async (accountId: string) => billing.view(await as(accountId)),
      change: async (accountId: string, planCode: string) =>
        billing.changePlan(await as(accountId), { planCode }),
      async upgrade(accountId: string, planCode: string) {
        const ctx = await as(accountId);
        const { quote } = await billing.previewChange(ctx, { planCode });
        if (!quote) throw new Error('not an upgrade');
        return () => billing.changePlan(ctx, { planCode, quote });
      },
      /**
       * Somebody saves a card on the provider's page, some time later: the new owner once the release
       * is finished, or the former one on a page they still have open.
       */
      addCard(customerId: string, id: string): void {
        clock.advance(10 * MINUTE);
        gateway.addPaymentMethod(customerId, { id: `${id}_${officeId}`, createdAt: clock.now() });
      },
      records: (): Promise<StoredSubscription[]> => repository.findRecentForOffice(officeId, 20),
      async record(id: string): Promise<StoredSubscription> {
        const record = await repository.findById(id);
        if (!record) throw new Error('no record');
        return record;
      },
      raw: (id: string) => rows.findOne({ _id: new Types.ObjectId(id) }),
      /** `createdAt` is the database's own clock; a spec that needs its age says it. */
      madeAt: (id: string, createdAt: Date) =>
        rows.updateOne({ _id: new Types.ObjectId(id) }, { $set: { createdAt } }),
      owed: async () => (await repository.findReleaseOwed(officeId)).length,
    };
  }

  return {
    scenario,
    repository,
    connection,
    rows,
    clear: async () => {
      await rows.deleteMany({});
      await connection.collection('paymentEvents').deleteMany({});
    },
    close: () => moduleRef.close(),
  };
}

export type PayerReleaseHarness = Awaited<ReturnType<typeof payerReleaseHarness>>;
export type Scenario = ReturnType<PayerReleaseHarness['scenario']>;
