// SPEC-012 BR-012-11, BR-012-20, BR-012-28, BR-012-31, SPEC-011 BR-011-05, BR-011-39: the plan of an
// office is its owner's, end to end on a real MongoDB with everything that production will bind once
// offices open: the real membership, plan and members sources, live sessions, and only the payment
// provider and the mailer as fakes (TS-07). What happens to the former owner's card at every step and at
// the same moment is in payer-release.spec.ts. Every name and address is fake (TS-27).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getConnectionToken } from '@nestjs/mongoose';
import { type Connection, Types } from 'mongoose';
import { OFFICE_PLAN_SOURCE } from '../../src/access/sources/office-plan.source.js';
import { Decimal } from '../../src/common/money/money.js';
import { OfficeOwnerChange } from '../../src/offices/office-owner-change.js';
import { OfficesCoreModule } from '../../src/offices/offices-core.module.js';
import { StoredOfficeMembersSource } from '../../src/offices/stored-office-members.source.js';
import { PaymentGateway } from '../../src/payments/payment-gateway.js';
import { PlansService } from '../../src/plans/plans.service.js';
import { OFFICE_MEMBERS_SOURCE } from '../../src/subscriptions/ports/office-members.source.js';
import { SubscriptionOfficePlanSource } from '../../src/subscriptions/subscription-office-plan.source.js';
import { SubscriptionsBillingModule } from '../../src/subscriptions/subscriptions-billing.module.js';
import { SubscriptionsRepository } from '../../src/subscriptions/subscriptions.repository.js';
import { SubscriptionsService } from '../../src/subscriptions/subscriptions.service.js';
import { aProviderSubscription } from '../builders/provider-subscription.builder.js';
import { DAY, MINUTE } from '../fakes/fake-clock.js';
import { FakePaymentGateway } from '../fakes/fake-payment-gateway.js';
import { answerOf, type TestAccount } from '../isolation/support/isolation-app.js';
import { createOfficesApp, type OfficesApp } from '../support/offices-app.js';
import { useTestDatabase } from '../support/test-database.js';

const PLAN_PATH = '/api/office/subscription';
const OWNER_REQUIRED = { status: 403, body: { code: 'OFFICE_OWNER_REQUIRED', context: {} } };

describe('SPEC-012 BR-012-11: the plan of an office is its owner’s', () => {
  const db = useTestDatabase();
  const gateway = new FakePaymentGateway();
  let app: OfficesApp;
  let connection: Connection;
  let subscriptions: SubscriptionsRepository;
  let sync: SubscriptionsService;
  let plans: PlansService;
  let counter = 0;
  /** A new office for each test: Ana owns it and Bia is a member. */
  let ana: TestAccount;
  let bia: TestAccount;
  let officeId: string;
  /** The provider's id of the office's subscription. */
  let providerId: string;
  let customerId: string;

  const account = (name: string) => app.signUp(`p${(counter += 1)}`, name);
  const now = () => app.harness.clock.now();
  const failedEmails = () =>
    app.harness.mailbox.paymentFailedEmails.map(({ email, name }) => ({ email, name }));
  const setStatus = (who: TestAccount, status: string) =>
    connection
      .collection('users')
      .updateOne({ _id: new Types.ObjectId(who.id) }, { $set: { status } });
  const officeSeenBy = async (who: TestAccount) =>
    (await app.as(who).get('/api/office').expect(200)).body as Record<string, unknown>;

  /** The provider says this of the subscription from now on, and an event tells us to read it. */
  async function providerSays(
    changes: Partial<Parameters<FakePaymentGateway['setSubscription']>[0]>,
    type: 'subscription.changed' | 'invoice.payment_failed' = 'subscription.changed',
  ): Promise<string> {
    const id = `evt_${(counter += 1)}`;
    gateway.setSubscription({ ...gateway.current(providerId), ...changes });
    await sync.handleProviderEvent({ id, type, subscriptionId: providerId });
    return id;
  }
  const paymentFails = () => providerSays({ status: 'past_due' }, 'invoice.payment_failed');

  /** The office buys the plan of 5, with its first payment confirmed `paidAgo` ms ago. */
  async function subscribe(paidAgo: number): Promise<void> {
    const plan = await plans.findByCode('escritorio-5');
    if (!plan) throw new Error('no plan');
    const pending = await subscriptions.createPending({
      buyerUserId: ana.id,
      planId: plan.id,
      planCode: plan.code,
      activeJourneyLimit: plan.activeJourneyLimit,
      officeId,
    });
    providerId = `sub_${pending.id}`;
    customerId = `cus_${pending.id}`;
    const start = new Date(now().getTime() - paidAgo);
    gateway.addCustomer(customerId, {
      holder: { accountId: ana.id, name: 'Ana Titular', email: ana.email },
    });
    gateway.addPaymentMethod(customerId, { id: `pm_ana_${officeId}`, createdAt: start });
    gateway.setSubscription(
      aProviderSubscription({
        id: providerId,
        customerId,
        defaultPaymentMethodId: `pm_ana_${officeId}`,
        subscriptionRef: pending.id,
        priceId: plan.stripePriceId,
        currentPeriodStart: start,
        currentPeriodEnd: new Date(start.getTime() + 30 * DAY),
        firstInvoicePaidAt: start,
      }),
    );
    await sync.handleProviderEvent({
      id: `evt_${pending.id}`,
      type: 'checkout.completed',
      subscriptionId: providerId,
      subscriptionRef: pending.id,
    });
  }

  /** Ana asks Bia to take the office over, and Bia accepts, both through the API. */
  async function passOwnership(): Promise<void> {
    const { id } = (await app.offices.store.activeMembershipOf(bia.id)) ?? {};
    await app.as(ana).post('/api/office/owner-request').send({ memberId: id }).expect(200);
    await app.as(bia).post('/api/office/owner-request/accept').expect(204);
  }

  /** Bia adds her card on the provider's page, a while after the office passed to her. */
  function biaAddsHerCard(): void {
    const createdAt = new Date(now().getTime() + MINUTE);
    gateway.addPaymentMethod(customerId, { id: `pm_bia_${officeId}`, createdAt });
  }

  const get = (who: TestAccount, path: string) => answerOf(app.as(who).get(`${PLAN_PATH}${path}`));
  const post = (who: TestAccount, path: string, body: object = {}) =>
    answerOf(app.as(who).post(`${PLAN_PATH}/${path}`).send(body));

  /** The owner uses the eight routes, one after the other, as the plan goes from active to ended. */
  async function useAllEight(who: TestAccount): Promise<void> {
    const ok = (body: object) => ({ status: 200, body: expect.objectContaining(body) as unknown });
    expect(await get(who, '')).toEqual(ok({ officeId, status: 'ACTIVE' }));
    expect(await get(who, '/invoices')).toEqual(ok({ total: 0 }));
    expect(await post(who, 'change-preview', { planCode: 'escritorio-10' })).toEqual(
      ok({ change: 'upgrade' }),
    );
    expect(await post(who, 'change', { planCode: 'escritorio-2' })).toEqual(
      ok({ scheduledChange: expect.objectContaining({ planCode: 'escritorio-2' }) }),
    );
    expect(await post(who, 'billing-portal')).toEqual(ok({ url: expect.any(String) }));
    expect(await post(who, 'cancel')).toEqual(ok({ status: 'CANCELING' }));
    expect(await post(who, 'undo-cancel')).toEqual(ok({ status: 'ACTIVE' }));
    await providerSays({ status: 'canceled', endedAt: now() });
    expect(await post(who, 'checkout', { planCode: 'escritorio-5' })).toEqual(
      ok({ url: expect.any(String) }),
    );
  }

  beforeAll(async () => {
    app = await createOfficesApp(
      db,
      {},
      [SubscriptionsBillingModule, OfficesCoreModule],
      (builder) =>
        builder
          .overrideProvider(PaymentGateway)
          .useValue(gateway)
          .overrideProvider(OFFICE_PLAN_SOURCE)
          .useFactory({
            factory: (source: SubscriptionOfficePlanSource) => source,
            inject: [SubscriptionOfficePlanSource],
          })
          .overrideProvider(OFFICE_MEMBERS_SOURCE)
          .useValue({
            memberContacts: (id: string) => members().memberContacts(id),
            presentOwner: (id: string) => members().presentOwner(id),
          }),
    );
    const { moduleRef } = app.harness;
    const members = () => moduleRef.get(StoredOfficeMembersSource, { strict: false });
    connection = moduleRef.get<Connection>(getConnectionToken());
    subscriptions = moduleRef.get(SubscriptionsRepository, { strict: false });
    sync = moduleRef.get(SubscriptionsService, { strict: false });
    plans = moduleRef.get(PlansService, { strict: false });
    const catalog = [
      [2, '99.90'],
      [5, '199.90'],
      [10, '349.90'],
    ].map(([limit, price]) => ({
      code: `escritorio-${limit}`,
      name: `Escritório ${limit}`,
      price: new Decimal(price ?? 0),
      interval: 'month' as const,
      activeJourneyLimit: Number(limit),
      stripePriceId: `price_${limit}`,
      status: 'OFFERED' as const,
      sortOrder: Number(limit),
    }));
    catalog.forEach((plan) => gateway.listsPlan(plan));
    await plans.upsertCatalog(catalog);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    [ana, bia] = [await account('Ana Titular'), await account('Bia Colega')];
    officeId = await app.offices.create('Azul Assessoria', ana);
    await app.offices.join(officeId, bia);
    app.harness.mailbox.paymentFailedEmails.length = 0;
    app.harness.mailbox.ownershipRequests.length = 0;
  });

  it('the owner uses the eight routes, and never the other member', async () => {
    await subscribe(10 * DAY); // past the 7 days of the refund, so cancelling stops the renewal

    await useAllEight(ana);

    expect(await get(bia, '')).toEqual(OWNER_REQUIRED);
  });

  it('BR-011-39, BR-002-15: once the ownership passed, the former owner is refused on the next request, same session, and the new one has it all', async () => {
    await subscribe(10 * DAY);
    expect((await get(ana, '')).status).toBe(200);
    await passOwnership();
    const asked = [gateway.invoiceReads, gateway.previewRequests.length, gateway.retrievals.length];
    const pages = gateway.portalSessions.length + gateway.checkouts.length;

    expect(await get(ana, '')).toEqual(OWNER_REQUIRED);
    expect(await get(ana, '/invoices')).toEqual(OWNER_REQUIRED);
    for (const [path, body] of [
      ['checkout', { planCode: 'escritorio-5' }],
      ['change', { planCode: 'escritorio-2' }],
      ['change-preview', { planCode: 'escritorio-10' }],
      ['cancel', {}],
      ['undo-cancel', {}],
      ['billing-portal', {}],
    ] as const) {
      expect(await post(ana, path, body)).toEqual(OWNER_REQUIRED);
      expect(await post(ana, path, { ...body, officeId })).toEqual(OWNER_REQUIRED);
    }

    expect([
      gateway.invoiceReads,
      gateway.previewRequests.length,
      gateway.retrievals.length,
    ]).toEqual(asked);
    expect(gateway.portalSessions.length + gateway.checkouts.length).toBe(pages);
    // BR-012-31: the new one continues the plan with her own card, and then has it all.
    biaAddsHerCard();
    expect(await post(bia, 'undo-cancel')).toMatchObject({ status: 200 });
    app.harness.clock.advance(2 * MINUTE); // one undo is asked of the provider once a minute
    await useAllEight(bia);
  });

  describe('BR-012-31: when the office passes', () => {
    it('the former owner’s card is gone and the renewal stopped by the time the acceptance is answered', async () => {
      await subscribe(10 * DAY);

      await passOwnership();

      expect(gateway.paymentMethodsOf(customerId)).toEqual([]);
      expect(gateway.customer(customerId).holder).toEqual({
        accountId: bia.id,
        name: 'Bia Colega',
        email: bia.email,
      });
      expect(await get(bia, '')).toMatchObject({
        status: 200,
        body: { status: 'CANCELING', canUndoCancel: true, paymentMethodRequired: true },
      });
      expect(gateway.renew(providerId)).toBe('ended');
      expect(gateway.charges).toEqual([]);
    });

    it('the new owner is told to add a card, and continues with hers', async () => {
      await subscribe(10 * DAY);
      expect((await get(ana, '')).body).toMatchObject({ paymentMethodRequired: false });
      await passOwnership();
      const needed = { status: 409, body: { code: 'PAYMENT_METHOD_REQUIRED', context: {} } };

      expect(await post(bia, 'undo-cancel')).toEqual(needed);

      expect(await post(bia, 'billing-portal')).toMatchObject({ status: 200 });
      expect(gateway.portalSessions[gateway.portalSessions.length - 1]).toMatchObject({
        customerId,
      });
      biaAddsHerCard();
      expect(await post(bia, 'undo-cancel')).toMatchObject({
        status: 200,
        body: { status: 'ACTIVE', paymentMethodRequired: false },
      });
      expect(gateway.renew(providerId)).toBe('charged');
      expect(gateway.charges.map(({ paymentMethodId }) => paymentMethodId)).toContain(
        `pm_bia_${officeId}`,
      );
    });

    it('with the provider down, the office passes all the same, and nothing that could charge goes on', async () => {
      await subscribe(10 * DAY);
      const pending = { status: 409, body: { code: 'PAYER_RELEASE_PENDING', context: {} } };
      const pages = gateway.portalSessions.length;
      gateway.onCall = () => Promise.reject(new Error('unreachable'));
      try {
        await passOwnership();

        expect(await post(bia, 'undo-cancel')).toEqual(pending);
        expect(await post(bia, 'change', { planCode: 'escritorio-2' })).toEqual(pending);
        expect(await post(bia, 'checkout', { planCode: 'escritorio-5' })).toEqual(pending);
        // The provider's page would show the former owner's card, and take it for an unpaid charge.
        expect(await post(bia, 'billing-portal')).toEqual(pending);
        expect(gateway.portalSessions).toHaveLength(pages);
        expect(await get(bia, '')).toMatchObject({
          status: 200,
          body: { status: 'ACTIVE', paymentMethodRequired: true },
        });
      } finally {
        gateway.onCall = undefined;
      }

      // The next request finishes it.
      expect(await post(bia, 'billing-portal')).toMatchObject({ status: 200 });
      expect(gateway.paymentMethodsOf(customerId)).toEqual([]);
    });

    it('a change of owner that is not stored owes nothing', async () => {
      await subscribe(10 * DAY);
      const { id } = (await app.offices.store.activeMembershipOf(bia.id)) ?? {};
      await app.as(ana).post('/api/office/owner-request').send({ memberId: id }).expect(200);
      const offices = app.harness.moduleRef.get(OfficeOwnerChange, { strict: false });
      const make = offices.make.bind(offices);
      const failing = vi.spyOn(offices, 'make').mockImplementation(async (change, session) => {
        await make(change, session);
        throw new Error('injected');
      });

      await app.as(bia).post('/api/office/owner-request/accept').expect(500);
      failing.mockRestore();

      const row = await connection.collection('subscriptions').findOne({
        officeId: new Types.ObjectId(officeId),
      });
      expect(row).not.toHaveProperty('releaseOwedSince');
      expect(row?.['payerAccountId']).toEqual(new Types.ObjectId(ana.id));
    });

    it('what a plain member is told of the plan does not change', async () => {
      await subscribe(10 * DAY);
      await passOwnership();

      expect(JSON.stringify(await officeSeenBy(ana))).not.toMatch(/payment|payer|release/i);
    });
  });

  it('BR-012-21, BR-012-28, BR-012-29: a plan that ended with a refund is told to every member at once, and to a colleague asked to take over', async () => {
    await subscribe(DAY);
    expect(await officeSeenBy(bia)).toMatchObject({ planLapsed: false, readOnlyAt: null });

    expect(await post(ana, 'cancel')).toMatchObject({ status: 200, body: { status: 'LAPSED' } });

    const readOnlyAt = new Date(now().getTime() + 10 * DAY).toISOString();
    for (const who of [ana, bia]) {
      expect(await officeSeenBy(who)).toMatchObject({ planLapsed: true, readOnlyAt });
    }
    await passOwnership();
    expect(app.harness.mailbox.ownershipRequests[0]?.request.planEnded).toBe(true);
  });

  describe('BR-012-20: a renewal that could not be charged', () => {
    it('is told to the present owner only, whoever bought the plan', async () => {
      await subscribe(10 * DAY);

      await paymentFails();
      expect(failedEmails()).toEqual([{ email: ana.email, name: 'Ana Titular' }]);

      await passOwnership();
      await paymentFails(); // the provider tries again, with an event of its own
      expect(failedEmails().slice(1)).toEqual([{ email: bia.email, name: 'Bia Colega' }]);
    });

    it('BR-009-15: with a deactivated owner nobody is told, the event is done, and a later attempt reaches a reactivated one', async () => {
      await subscribe(10 * DAY);
      await setStatus(ana, 'deactivated');

      const event = await paymentFails(); // no error, so the provider gets a 2xx and does not retry

      const row = await connection.collection('paymentEvents').findOne({ stripeEventId: event });
      expect(row?.['processedAt']).toBeInstanceOf(Date);
      expect(row?.['emailSentAt'] ?? null).toBeNull();
      expect(row?.['emailClaimedUntil'] ?? null).toBeNull();
      await setStatus(ana, 'active');
      // The same event delivered again by hand is a repeat: it does nothing.
      await sync.handleProviderEvent({
        id: event,
        type: 'invoice.payment_failed',
        subscriptionId: providerId,
      });
      expect(failedEmails()).toEqual([]);

      await paymentFails();
      expect(failedEmails()).toEqual([{ email: ana.email, name: 'Ana Titular' }]);
    });

    it('is not told to the other members at all: their office shows no lapse', async () => {
      await subscribe(10 * DAY);
      await paymentFails();

      expect(await officeSeenBy(bia)).toMatchObject({ planLapsed: false, readOnlyAt: null });
    });
  });
});
