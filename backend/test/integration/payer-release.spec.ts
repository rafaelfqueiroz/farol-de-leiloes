// SPEC-012 BR-012-31, SPEC-011 BR-011-39, ADR-005 (TS-02): after an office passes to another owner, the
// former one is never charged again and nothing of the new one is lost, on a real MongoDB: with the
// process dying or the provider failing at EVERY step of the release, with two releases at once, with a
// slow one that wakes up late, and with requests that cross the change in both orders. The provider is
// the fake that behaves as documented (test/fakes/fake-payment-gateway.ts). The same through the API is
// in office-plan-owner.spec.ts. Every name and address is fake (TS-27).
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Types } from 'mongoose';
import { DomainError } from '../../src/common/errors/domain-error.js';
import { RELEASE_BATCH_SIZE } from '../../src/subscriptions/payer-release.service.js';
import { DAY, HOUR, MINUTE, SECOND } from '../fakes/fake-clock.js';
import {
  ANA,
  BIA,
  CAIO,
  Hold,
  Interruption,
  NOW,
  payerReleaseHarness,
  type PayerReleaseHarness,
  type Scenario,
} from '../support/payer-release-harness.js';
import { useTestDatabase } from '../support/test-database.js';

/** The provider's call that reads the unpaid invoices. */
const OPEN_INVOICES = 'listOpenInvoices';
const refused = (code: ConstructorParameters<typeof DomainError>[0]) => new DomainError(code);
const RELEASE_PENDING = refused('PAYER_RELEASE_PENDING');
const METHOD_REQUIRED = refused('PAYMENT_METHOD_REQUIRED');
const OWNER_REQUIRED = refused('OFFICE_OWNER_REQUIRED');

/** A failure says at which point of the release it happened. */
async function named(where: string, check: Promise<void>): Promise<void> {
  try {
    await check;
  } catch (error) {
    if (error instanceof Error) error.message = `${where}: ${error.message}`;
    throw error;
  }
}

describe('SPEC-012 BR-012-31: the payer after a change of owner', () => {
  const db = useTestDatabase();
  let h: PayerReleaseHarness;
  let t: Scenario;

  beforeAll(async () => {
    h = await payerReleaseHarness(db);
  });
  afterAll(async () => {
    await h.close();
  });
  afterEach(async () => {
    await h.clear();
  });

  const bias = () => `pm_bia_${t.officeId}`;
  type Subscribed = Awaited<ReturnType<Scenario['subscribed']>>;

  /** Everything BR-012-31 promises once the release is finished, for the office Bia now owns. */
  async function expectReleased(
    { id, providerId, customerId }: Subscribed,
    { methods = [] as string[], owner = BIA as string | null } = {},
  ): Promise<void> {
    expect(await t.owed()).toBe(0);
    const row = await t.raw(id);
    for (const field of [
      'payerAccountId',
      'releaseOwedSince',
      'releaseLeaseToken',
      'releaseFailedAt',
    ]) {
      expect(row).not.toHaveProperty(field);
    }
    const provider = t.gateway.current(providerId);
    expect(provider.status === 'canceled' || provider.cancelAtPeriodEnd).toBe(true);
    expect(provider.scheduledPriceId).toBeNull();
    expect(await t.record(id)).toMatchObject({
      cancelAtPeriodEnd: provider.cancelAtPeriodEnd,
      scheduledPlanId: null,
    });
    expect(t.gateway.paymentMethodsOf(customerId)).toEqual(methods);
    expect(t.gateway.customer(customerId)).toMatchObject({
      holder:
        owner === null
          ? null
          : { accountId: owner, name: 'Titular Teste', email: `${owner}@example.test` },
      otherPersonalData: false,
      defaultPaymentMethodId: null,
    });
  }

  /** The new owner continues with a card of their own, and only that card is charged from then on. */
  async function expectNewOwnerContinues({ providerId, customerId }: Subscribed): Promise<void> {
    const before = t.gateway.charges.length;
    if (!t.gateway.paymentMethodsOf(customerId).includes(bias())) t.addCard(customerId, 'pm_bia');
    expect(await t.undo(BIA)).toMatchObject({ status: 'ACTIVE', paymentMethodRequired: false });
    await t.job.runPayerReleases();
    await t.job.run();
    expect(t.gateway.paymentMethodsOf(customerId)).toEqual([bias()]);
    expect(t.gateway.renew(providerId)).toBe('charged');
    expect(t.gateway.charges.slice(before)).toEqual([
      { subscriptionId: providerId, paymentMethodId: bias() },
    ]);
  }

  // ---- Each state of the plan -----------------------------------------------------------------

  describe('each state of the plan when the office passes', () => {
    it('active: the renewal stops, the card goes, the plan stays until the end of the paid period', async () => {
      t = h.scenario();
      const sub = await t.subscribed();
      const { currentPeriodEnd } = t.gateway.current(sub.providerId);
      await t.passTo(BIA);

      expect(await t.release.ownerChanged(t.officeId)).toBe(true);

      await expectReleased(sub);
      expect(await t.record(sub.id)).toMatchObject({ status: 'CANCELING', currentPeriodEnd });
      expect(t.gateway.renew(sub.providerId)).toBe('ended');
      expect(t.gateway.charges).toEqual([]);
    });

    it('with a scheduled downgrade: it is dropped, and the new owner continues on the present plan', async () => {
      t = h.scenario();
      const sub = await t.subscribed({
        scheduledPriceId: 'price_2',
        scheduledChangeAt: new Date(NOW.getTime() + 21 * DAY),
      });
      await t.passTo(BIA);

      expect(await t.release.ownerChanged(t.officeId)).toBe(true);

      await expectReleased(sub);
      await expectNewOwnerContinues(sub);
      expect(t.gateway.current(sub.providerId).priceId).toBe('price_5');
    });

    it('already cancelling: it stays so, and nothing is asked of its renewal', async () => {
      t = h.scenario();
      const sub = await t.subscribed({ cancelAtPeriodEnd: true });
      await t.passTo(BIA);

      expect(await t.release.ownerChanged(t.officeId)).toBe(true);

      await expectReleased(sub);
      expect(t.gateway.cancelAtPeriodEndChanges).toEqual([]);
    });

    it('past due: the failed charge stays due, and only the new owner’s card can pay it', async () => {
      t = h.scenario();
      const sub = await t.subscribed({ status: 'past_due' });
      await t.passTo(BIA);

      expect(await t.release.ownerChanged(t.officeId)).toBe(true);

      await expectReleased(sub);
      expect(await t.record(sub.id)).toMatchObject({ status: 'PAST_DUE' });
      t.addCard(sub.customerId, 'pm_bia');
      expect(await t.undo(BIA)).toMatchObject({ status: 'PAST_DUE', cancelAtPeriodEnd: false });
      expect(t.gateway.renew(sub.providerId)).toBe('charged');
      expect(t.gateway.charges).toEqual([
        { subscriptionId: sub.providerId, paymentMethodId: bias() },
      ]);
    });

    it('inside the first 7 days: no refund, and the plan does not end', async () => {
      t = h.scenario();
      const sub = await t.subscribed({}, { paidDaysAgo: 2 });
      await t.passTo(BIA);

      expect(await t.release.ownerChanged(t.officeId)).toBe(true);

      await expectReleased(sub);
      expect(t.gateway.refundRequests).toEqual([]);
      expect(t.gateway.cancelledSubscriptions).toEqual([]);
      expect(await t.record(sub.id)).toMatchObject({ status: 'CANCELING', refundedAt: null });
      // BR-012-29: the new owner, who cancels for good, still gets the office's money back.
      expect(await t.cancel(BIA)).toMatchObject({ status: 'LAPSED' });
      expect(t.gateway.refunds).toHaveLength(1);
    });

    it.each([
      ['in the grace period', 3],
      ['read-only', 30],
    ])('lapsed, %s: the renewal is not touched, the card goes', async (_case, daysAgo) => {
      t = h.scenario();
      const sub = await t.subscribed({
        status: 'canceled',
        endedAt: new Date(NOW.getTime() - daysAgo * DAY),
      });
      await t.passTo(BIA);

      expect(await t.release.ownerChanged(t.officeId)).toBe(true);

      await expectReleased(sub);
      expect(t.gateway.cancelAtPeriodEndChanges).toEqual([]);
      expect(await t.record(sub.id)).toMatchObject({ status: 'LAPSED' });
      expect(await t.view(BIA)).toMatchObject({ status: 'LAPSED', paymentMethodRequired: false });
    });

    it('lapsed with a checkout open: its session is closed and the record goes', async () => {
      t = h.scenario();
      const old = await t.subscribed({ status: 'canceled' });
      await t.checkout(ANA);
      await t.passTo(BIA);

      expect(await t.release.ownerChanged(t.officeId)).toBe(true);

      await expectReleased(old);
      expect(t.gateway.expiredSessions).toEqual(['cs_fake_1']);
      expect(await t.records()).toHaveLength(1);
      // The new owner can buy at once, on the office's own customer, and is the one who pays.
      await t.checkout(BIA);
      expect(t.gateway.checkouts[1]?.customerId).toBe(old.customerId);
      expect((await t.records())[0]).toMatchObject({ payerAccountId: BIA, buyerUserId: BIA });
    });

    it('several old records, on two customers: every one is released, the one in effect first', async () => {
      t = h.scenario();
      const first = await t.subscribed({ status: 'canceled' }, { customerId: `old_${t.officeId}` });
      const second = await t.subscribed({ status: 'canceled' });
      const now = await t.subscribed();
      await t.passTo(BIA);

      expect(await t.release.ownerChanged(t.officeId)).toBe(true);

      for (const sub of [first, second, now]) await expectReleased(sub);
      expect(t.gateway.retrievals.slice(3)[0]).toBe(now.providerId);
    });

    it('an office left with no owner keeps nobody’s name', async () => {
      t = h.scenario();
      const sub = await t.subscribed();
      await t.passTo(null);

      expect(await t.release.ownerChanged(t.officeId)).toBe(true);

      await expectReleased(sub, { owner: null });
    });

    it('an office with no subscription owes nothing', async () => {
      t = h.scenario();
      await t.passTo(BIA);

      expect(await t.owed()).toBe(0);
      expect(await t.release.ownerChanged(t.officeId)).toBe(true);
    });
  });

  // ---- The release stopped at every step ------------------------------------------------------

  describe('stopped at every step, and then repaired', () => {
    /** Each state with what the release has to do in it. Answers the subscription to look at. */
    const STATES: Record<string, () => Promise<{ sub: Subscribed; paidByAna: number }>> = {
      'an active plan with a scheduled downgrade': async () => ({
        sub: await t.subscribed({
          scheduledPriceId: 'price_2',
          scheduledChangeAt: new Date(NOW.getTime() + 21 * DAY),
        }),
        paidByAna: 0,
      }),
      'a lapsed plan with an open checkout': async () => {
        const sub = await t.subscribed({ status: 'canceled' });
        await t.checkout(ANA);
        return { sub, paidByAna: 0 };
      },
      'a checkout that is paid after the office passed': async () => {
        const old = await t.subscribed({ status: 'canceled' });
        await t.checkout(ANA);
        const [open] = await t.records();
        const providerId = 'sub_of_cs_fake_1';
        return {
          sub: { id: open?.id ?? '', providerId, customerId: old.customerId },
          paidByAna: 1,
        };
      },
    };

    async function prepared(state: string) {
      await h.clear(); // each scenario's provider gives the same ids
      t = h.scenario();
      const prepare = STATES[state];
      if (!prepare) throw new Error('no such state');
      const { sub, paidByAna } = await prepare();
      await t.passTo(BIA);
      if (paidByAna > 0) {
        // Ana had the provider's page open: she pays 3 minutes later, with a card she types there.
        t.clock.advance(3 * MINUTE);
        t.gateway.payCheckout('cs_fake_1', { id: 'pm_ana_late', createdAt: t.clock.now() });
      }
      const interruption = new Interruption();
      t.listeners.push(interruption);
      return { sub, paidByAna, interruption, process: t.watchedProcess() };
    }

    it.each(Object.keys(STATES))('%s', { timeout: 240_000 }, async (state) => {
      const dry = await prepared(state);
      expect(await dry.process.release.ownerChanged(t.officeId)).toBe(true);
      const { points } = dry.interruption;
      // The calls that matter are among the points.
      expect(points).toEqual(
        expect.arrayContaining(['before detachPaymentMethod', 'after finishRelease']),
      );

      for (const how of ['dies', 'fails'] as const) {
        for (const [index, point] of points.entries()) {
          const where = `${how} at ${index}, ${point}`;
          const { sub, paidByAna, interruption, process } = await prepared(state);
          interruption.stopAt(index, how);

          const run = process.release.ownerChanged(t.officeId);
          await Promise.race([interruption.reached, run]);
          if (how === 'fails') await run; // it never throws

          // Nothing says "done" while the former owner could still be charged.
          const stopped = t.gateway.current(sub.providerId);
          if ((await t.owed()) === 0) {
            expect(t.gateway.paymentMethodsOf(sub.customerId), where).toEqual([]);
            expect(stopped.cancelAtPeriodEnd || stopped.status === 'canceled', where).toBe(true);
          }

          // Before anything is repaired, Ana saves another card on a page she still has open. Once the
          // release is finished a card is Bia's: only she can open a page then.
          const finished = (await t.owed()) === 0;
          t.addCard(sub.customerId, finished ? 'pm_bia' : 'pm_ana_open_page');
          await t.job.runPayerReleases();

          await named(where, expectReleased(sub, { methods: finished ? [bias()] : [] }));
          expect(t.gateway.charges.length, where).toBe(paidByAna);
          expect(t.gateway.refundRequests, where).toEqual([]);
          if (state.startsWith('a lapsed')) {
            expect(t.gateway.checkoutSessions.get('cs_fake_1')?.state, where).toBe('expired');
            expect(await t.records(), where).toHaveLength(1);
            continue;
          }
          await named(where, expectNewOwnerContinues(sub));
        }
      }
    });

    it('the provider down for hours: nothing is lost, and the first repair after it does it all', async () => {
      t = h.scenario();
      const sub = await t.subscribed();
      let down = true;
      t.listeners.push({
        pass: () => (down ? Promise.reject(new Error('unreachable')) : Promise.resolve()),
      });
      await t.passTo(BIA);

      expect(await t.release.ownerChanged(t.officeId)).toBe(false);
      for (let tick = 0; tick < 3; tick += 1) {
        t.clock.advance(10 * MINUTE);
        await t.job.runPayerReleases();
      }
      expect(await t.owed()).toBe(1);
      expect(t.runs).toEqual(Array(3).fill('subscriptions-payer-release PARTIAL_FAILURE'));
      down = false;
      t.clock.advance(10 * MINUTE);
      await t.job.runPayerReleases();

      await expectReleased(sub);
      expect(t.runs[3]).toBe('subscriptions-payer-release ok');
    });

    it('a card saved on a page the former owner still has open, while the provider does not answer us', async () => {
      t = h.scenario();
      const sub = await t.subscribed();
      let down = true;
      t.listeners.push({
        pass: () => (down ? Promise.reject(new Error('unreachable')) : Promise.resolve()),
      });
      await t.passTo(BIA);
      expect(await t.release.ownerChanged(t.officeId)).toBe(false);
      t.addCard(sub.customerId, 'pm_ana_open_page');
      down = false;

      await t.job.runPayerReleases();

      await expectReleased(sub);
      await expect(t.undo(BIA)).rejects.toEqual(METHOD_REQUIRED);
      expect(t.gateway.renew(sub.providerId)).toBe('ended');
      expect(t.gateway.charges).toEqual([]);
    });

    it('the same, with the plan released already and an old record on another customer still owed', async () => {
      t = h.scenario();
      const old = await t.subscribed({ status: 'canceled' }, { customerId: `old_${t.officeId}` });
      const sub = await t.subscribed();
      let failing = true;
      t.gateway.onRetrieve = (id) => {
        if (failing && id === old.providerId) throw new Error('refused');
      };
      await t.passTo(BIA);
      expect(await t.release.ownerChanged(t.officeId)).toBe(false);
      expect(await t.record(sub.id)).toMatchObject({ releaseOwedSince: null });
      t.addCard(sub.customerId, 'pm_ana_open_page');
      failing = false;

      await t.job.runPayerReleases();

      await expectReleased(sub);
      await expectReleased(old);
    });

    it('the renewal cannot be stopped: the card goes all the same, so nobody is charged', async () => {
      t = h.scenario();
      const sub = await t.subscribed();
      t.listeners.push({
        pass: (point) =>
          point === 'before setCancelAtPeriodEnd:true'
            ? Promise.reject(new Error('refused'))
            : Promise.resolve(),
      });
      await t.passTo(BIA);

      expect(await t.release.ownerChanged(t.officeId)).toBe(false);

      expect(await t.owed()).toBe(1);
      expect(t.gateway.paymentMethodsOf(sub.customerId)).toEqual([]);
      expect(t.gateway.renew(sub.providerId)).toBe('failed');
      expect(t.gateway.charges).toEqual([]);
    });
  });

  describe('one part of the provider that does not answer does not hold the other back', () => {
    async function without(call: string) {
      t = h.scenario();
      const sub = await t.subscribed();
      t.listeners.push({
        pass: (point) =>
          point === `before ${call}` ? Promise.reject(new Error('refused')) : Promise.resolve(),
      });
      await t.passTo(BIA);

      expect(await t.release.ownerChanged(t.officeId)).toBe(false);

      expect(await t.owed()).toBe(1);
      return sub;
    }

    it('the subscription cannot be read: the card goes', async () => {
      const sub = await without('retrieveSubscription');
      expect(t.gateway.paymentMethodsOf(sub.customerId)).toEqual([]);
      expect(t.gateway.renew(sub.providerId)).toBe('failed');
    });

    it('the invoices cannot be read: the renewal stops and the card goes', async () => {
      const sub = await without(OPEN_INVOICES);
      expect(t.gateway.current(sub.providerId).cancelAtPeriodEnd).toBe(true);
      expect(t.gateway.paymentMethodsOf(sub.customerId)).toEqual([]);
    });

    it('the customer cannot be read (a key without that permission): the renewal stops', async () => {
      const sub = await without('retrieveCustomer');
      expect(t.gateway.renew(sub.providerId)).toBe('ended');
      expect(t.gateway.charges).toEqual([]);
    });
  });

  // ---- At the same moment ---------------------------------------------------------------------

  describe('two at the same moment', () => {
    it('two releases at once: one does the work, and the other does nothing', async () => {
      t = h.scenario();
      const sub = await t.subscribed();
      await t.passTo(BIA);

      await Promise.all([
        t.release.ownerChanged(t.officeId),
        t.job.runPayerReleases(),
        t.release.ownerChanged(t.officeId),
      ]);

      await expectReleased(sub);
      expect(t.gateway.cancelAtPeriodEndChanges).toHaveLength(1);
    });

    /** Run 1 waits at `point`; ten minutes later another run finishes and Bia continues the plan. */
    async function slowRun(point: string) {
      t = h.scenario();
      const sub = await t.subscribed();
      const hold = new Hold(point);
      t.listeners.push(hold);
      await t.passTo(BIA);
      const slow = t.watchedProcess().release.ownerChanged(t.officeId);
      await hold.arrived;
      t.clock.advance(10 * MINUTE);
      expect(await t.release.ownerChanged(t.officeId)).toBe(true);
      await expectReleased(sub);
      t.addCard(sub.customerId, 'pm_bia');
      expect(await t.undo(BIA)).toMatchObject({ status: 'ACTIVE' });
      return { sub, hold, slow };
    }

    it.each([
      'after takeReleaseLease',
      'after retrieveSubscription',
      'after retrieveCustomer',
      'before keepReleaseLease',
      'before detachPaymentMethod',
      'before finishRelease',
    ])(
      'a slow release that wakes up (%s) after the new owner continued touches nothing',
      async (point) => {
        const { sub, hold, slow } = await slowRun(point);

        hold.letGo();
        await slow;

        expect(t.gateway.current(sub.providerId).cancelAtPeriodEnd).toBe(false);
        expect(t.gateway.paymentMethodsOf(sub.customerId)).toEqual([bias()]);
        expect(await t.record(sub.id)).toMatchObject({ payerAccountId: BIA, status: 'ACTIVE' });
        expect(t.gateway.renew(sub.providerId)).toBe('charged');
        expect(t.gateway.charges).toEqual([
          { subscriptionId: sub.providerId, paymentMethodId: bias() },
        ]);
      },
    );

    it('a slow release does not take a later owner’s checkout for the former one’s', async () => {
      t = h.scenario();
      await t.subscribed({ status: 'canceled' });
      const hold = new Hold('before markStrayReleaseOwed');
      t.listeners.push(hold);
      await t.passTo(BIA);
      const slow = t.watchedProcess().release.ownerChanged(t.officeId); // Bia is the owner it read
      await hold.arrived;
      t.clock.advance(10 * MINUTE);
      await t.passTo(CAIO);
      expect(await t.release.ownerChanged(t.officeId)).toBe(true);
      await t.checkout(CAIO);
      const [caios] = await t.records();
      await t.madeAt(caios?.id ?? '', t.clock.now());

      hold.letGo();
      await slow;

      expect(await t.owed()).toBe(0);
      expect(t.gateway.checkoutSessions.get('cs_fake_1')?.state).toBe('open');
    });

    it('the new owner undoes the cancellation while the release runs: refused, and nothing is resumed', async () => {
      t = h.scenario();
      const sub = await t.subscribed();
      const hold = new Hold('before detachPaymentMethod');
      t.listeners.push(hold);
      await t.passTo(BIA);
      const running = t.release.ownerChanged(t.officeId);
      await hold.arrived;

      await expect(t.undo(BIA)).rejects.toEqual(RELEASE_PENDING);
      expect(t.gateway.current(sub.providerId).cancelAtPeriodEnd).toBe(true);
      hold.letGo();
      expect(await running).toBe(true);

      await expectReleased(sub);
      await expectNewOwnerContinues(sub);
    });

    it('the new owner comes first, before any release ran: their request finishes it, then asks for a card', async () => {
      t = h.scenario();
      const sub = await t.subscribed();
      await t.passTo(BIA);

      await expect(t.undo(BIA)).rejects.toEqual(METHOD_REQUIRED);

      await expectReleased(sub);
      await expectNewOwnerContinues(sub);
    });

    it.each(['before', 'after'])(
      'an event of the provider %s each step of the release changes nothing of the outcome',
      async (moment) => {
        t = h.scenario();
        const sub = await t.subscribed({
          scheduledPriceId: 'price_2',
          scheduledChangeAt: new Date(NOW.getTime() + 21 * DAY),
        });
        let syncing = false;
        let events = 0;
        t.listeners.push({
          pass: async (point) => {
            if (syncing || !point.startsWith(moment)) return;
            syncing = true;
            events += 1;
            await t.sync.handleProviderEvent({
              id: `evt_${t.officeId}_${events}`,
              type: 'subscription.changed',
              subscriptionId: sub.providerId,
            });
            syncing = false;
          },
        });
        await t.passTo(BIA);

        expect(await t.watchedProcess().release.ownerChanged(t.officeId)).toBe(true);

        expect(events).toBeGreaterThan(8);
        await expectReleased(sub);
      },
    );
  });

  // ---- The office passes twice ----------------------------------------------------------------

  describe('the office passes twice', () => {
    it.each([
      ['on to Caio', CAIO],
      ['back to Ana', ANA],
    ])('%s, with the first release stopped half way', async (_case, next) => {
      t = h.scenario();
      const sub = await t.subscribed();
      const interruption = new Interruption();
      t.listeners.push(interruption);
      await t.passTo(BIA);
      const process = t.watchedProcess();
      const dead = new Hold('after detachPaymentMethod'); // never let go: the process died there
      t.listeners.push(dead);
      void process.release.ownerChanged(t.officeId);
      await dead.arrived;
      t.addCard(sub.customerId, 'pm_ana_open_page'); // on a page Ana still has open
      t.clock.advance(MINUTE);
      await t.passTo(next);
      t.clock.advance(10 * MINUTE);
      await t.job.runPayerReleases();

      await expectReleased(sub, { owner: next });
      expect(t.gateway.renew(sub.providerId)).toBe('ended');
      expect(t.gateway.charges).toEqual([]);
    });

    it.each([
      ['on to Caio', CAIO],
      ['back to Ana', ANA],
    ])('%s, while the first release is writing the owner before', async (_case, next) => {
      t = h.scenario();
      const sub = await t.subscribed();
      const hold = new Hold('before updateCustomer:holder');
      t.listeners.push(hold);
      await t.passTo(BIA);
      const first = t.release.ownerChanged(t.officeId);
      await hold.arrived;
      t.clock.advance(SECOND);
      await t.passTo(next);
      // The newer release waits its turn: a call of the older one is on its way.
      expect(await t.release.ownerChanged(t.officeId)).toBe(false);

      hold.letGo();

      expect(await first).toBe(true); // it sees the newer change, and does that one too
      await expectReleased(sub, { owner: next });
    });

    it.each([
      ['on to Caio', CAIO],
      ['back to Ana', ANA],
    ])(
      '%s, right before the first release is marked as done: it is owed for the newer change',
      async (_case, next) => {
        t = h.scenario();
        const sub = await t.subscribed();
        const hold = new Hold('before finishRelease');
        t.listeners.push(hold);
        await t.passTo(BIA);
        const first = t.watchedProcess().release.ownerChanged(t.officeId);
        await hold.arrived;
        t.clock.advance(MINUTE);
        t.addCard(sub.customerId, 'pm_ana_open_page'); // on a page Ana still has open
        t.clock.advance(MINUTE);
        await t.passTo(next);

        hold.letGo();

        expect(await first).toBe(true);
        await expectReleased(sub, { owner: next });
      },
    );

    it('on to Caio, after the first release read the provider: it writes nothing for Bia', async () => {
      t = h.scenario();
      const sub = await t.subscribed();
      const written = vi.spyOn(t.gateway, 'updateCustomer');
      const hold = new Hold('after retrieveCustomer');
      t.listeners.push(hold);
      await t.passTo(BIA);
      const first = t.release.ownerChanged(t.officeId);
      await hold.arrived;
      t.clock.advance(SECOND);
      await t.passTo(CAIO);

      hold.letGo();

      expect(await first).toBe(true);
      await expectReleased(sub, { owner: CAIO });
      expect(JSON.stringify(written.mock.calls)).not.toContain(BIA);
    });

    it('to a new owner who had already continued the plan: their card goes too', async () => {
      t = h.scenario();
      const sub = await t.subscribed();
      await t.passTo(BIA);
      await t.release.ownerChanged(t.officeId);
      t.addCard(sub.customerId, 'pm_bia');
      await t.undo(BIA);
      t.clock.advance(HOUR);
      await t.passTo(CAIO);

      expect(await t.release.ownerChanged(t.officeId)).toBe(true);

      await expectReleased(sub, { owner: CAIO });
    });
  });

  // ---- The invoices of the former owner ---------------------------------------------------------

  describe('an upgrade of the former owner that was not paid', () => {
    it('does not reach the new owner’s card, and its price never applies', async () => {
      t = h.scenario();
      const sub = await t.subscribed();
      await (
        await t.upgrade(ANA, 'escritorio-10')
      )(); // her card was refused: the invoice stays open
      await t.passTo(BIA);

      expect(await t.release.ownerChanged(t.officeId)).toBe(true);

      await expectReleased(sub);
      t.addCard(sub.customerId, 'pm_bia');
      await t.undo(BIA);
      t.gateway.retryOpenInvoices(sub.providerId);
      expect(t.gateway.charges).toEqual([]);
      expect(t.gateway.current(sub.providerId).priceId).toBe('price_5');
    });

    it('the same, when it was already on its way and arrived after the release', async () => {
      t = h.scenario();
      t.gateway.chargesUpgrades = true;
      const sub = await t.subscribed();
      const upgrade = await t.upgrade(ANA, 'escritorio-10');
      const hold = new Hold('before changeSubscriptionPrice');
      t.listeners.push(hold);
      const answer = upgrade().catch((error: unknown) => error);
      await hold.arrived;
      await t.passTo(BIA);
      expect(await t.release.ownerChanged(t.officeId)).toBe(true);
      hold.letGo();
      expect(await answer).toEqual(OWNER_REQUIRED);

      t.addCard(sub.customerId, 'pm_bia');
      await t.undo(BIA);
      t.gateway.retryOpenInvoices(sub.providerId);

      expect(t.gateway.charges).toEqual([]);
      expect(t.gateway.current(sub.providerId).priceId).toBe('price_5');
    });

    it('while it is being undone the new owner cannot continue, and then they do with their own card', async () => {
      t = h.scenario();
      t.gateway.chargesUpgrades = true;
      const sub = await t.subscribed();
      const upgrade = await t.upgrade(ANA, 'escritorio-10');
      const sent = new Hold('before changeSubscriptionPrice');
      t.listeners.push(sent);
      const answer = upgrade().catch((error: unknown) => error);
      await sent.arrived;
      await t.passTo(BIA);
      expect(await t.release.ownerChanged(t.officeId)).toBe(true);
      const reading = new Hold(`after ${OPEN_INVOICES}`);
      t.listeners.push(reading);
      sent.letGo();
      await reading.arrived;

      await expect(t.undo(BIA)).rejects.toEqual(RELEASE_PENDING);

      reading.letGo();
      expect(await answer).toEqual(OWNER_REQUIRED);
      await expectReleased(sub);
      await expectNewOwnerContinues(sub);
      t.gateway.retryOpenInvoices(sub.providerId);
      expect(t.gateway.current(sub.providerId).priceId).toBe('price_5');
    });

    it('the release is not done while one that cannot be voided is open', async () => {
      t = h.scenario();
      const sub = await t.subscribed();
      await (
        await t.upgrade(ANA, 'escritorio-10')
      )();
      let refusing = true;
      t.listeners.push({
        pass: (point) =>
          refusing && point === 'before voidInvoice'
            ? Promise.reject(new Error('refused'))
            : Promise.resolve(),
      });
      await t.passTo(BIA);

      expect(await t.release.ownerChanged(t.officeId)).toBe(false);
      expect(t.gateway.paymentMethodsOf(sub.customerId)).toEqual([]); // the rest was done
      refusing = false;
      await t.job.runPayerReleases();

      await expectReleased(sub);
      expect(t.gateway.voidedInvoices).toHaveLength(1);
    });

    it('the unpaid invoice of a renewal stays open: the new owner pays the period with their card', async () => {
      t = h.scenario();
      const sub = await t.subscribed({ defaultPaymentMethodId: 'pm_expired' });
      expect(t.gateway.renew(sub.providerId)).toBe('failed');
      await t.sync.refresh(sub.id);
      await t.passTo(BIA);

      expect(await t.release.ownerChanged(t.officeId)).toBe(true);

      expect(t.gateway.voidedInvoices).toEqual([]);
      t.addCard(sub.customerId, 'pm_bia');
      await t.undo(BIA);
      t.gateway.retryOpenInvoices(sub.providerId);
      expect(t.gateway.charges).toEqual([
        { subscriptionId: sub.providerId, paymentMethodId: bias() },
      ]);
      expect(t.gateway.current(sub.providerId).status).toBe('active');
    });
  });

  // ---- A payer who is not the owner, with nothing owed --------------------------------------------

  describe('somebody who does not own the office is still the payer, and nothing is owed', () => {
    /** Ana pays the plan of Bia's office, and no change of owner says so. */
    async function misplaced(): Promise<Subscribed> {
      t = h.scenario();
      const sub = await t.subscribed();
      t.members.owns(t.officeId, BIA);
      expect(await t.record(sub.id)).toMatchObject({ payerAccountId: ANA, releaseOwedSince: null });
      return sub;
    }

    it.each([
      ['undoes a cancellation', () => t.undo(BIA)],
      ['changes the plan', () => t.change(BIA, 'escritorio-2')],
    ])('the present owner %s: she is released, and a card is asked for', async (_case, ask) => {
      const sub = await misplaced();

      // The renewal has stopped by then, so a change of plan is refused for that reason.
      await expect(ask()).rejects.toEqual(
        _case.startsWith('undoes') ? METHOD_REQUIRED : refused('SUBSCRIPTION_NOT_CHANGEABLE'),
      );

      await expectReleased(sub);
      await expectNewOwnerContinues(sub);
    });

    it('the present owner opens the provider’s page: it does not show her card', async () => {
      const sub = await misplaced();

      await t.portal(BIA);

      expect(t.gateway.portalSessions).toHaveLength(1);
      await expectReleased(sub);
    });

    it.each([
      ['the provider’s page', () => t.portal(BIA)],
      ['a checkout', () => t.checkout(BIA)],
    ])('%s is refused while the mark did not take, and nothing is made', async (_case, ask) => {
      t = h.scenario();
      const sub = await t.subscribed({ status: 'canceled' });
      t.members.owns(t.officeId, BIA);
      // An event of the provider writes on the record between the read and the mark.
      const mark = vi
        .spyOn(h.repository, 'markReleaseOwedIfUnchanged')
        .mockImplementation(async (record, since) => {
          mark.mockRestore();
          await h.rows.updateOne(
            {},
            { $set: { updatedAt: new Date(record.readAt.getTime() + 1) } },
          );
          await h.repository.markReleaseOwedIfUnchanged(record, since);
        });

      await expect(ask()).rejects.toEqual(RELEASE_PENDING);

      expect(t.gateway.portalSessions).toEqual([]);
      expect(t.gateway.checkouts).toEqual([]);
      // The next request marks it.
      await ask();
      await expectReleased(sub);
    });

    it('the mark asks for the payer that was read, also when nothing else tells the two apart', async () => {
      const sub = await misplaced();
      const [read] = await h.repository.findPaidByAnother(t.officeId, BIA);
      if (!read) throw new Error('not found');
      // Written in the same millisecond.
      await h.rows.updateOne({}, { $set: { payerAccountId: new Types.ObjectId(BIA) } });

      await h.repository.markReleaseOwedIfUnchanged(read, t.clock.now());

      expect(await t.record(sub.id)).toMatchObject({ payerAccountId: BIA, releaseOwedSince: null });
    });

    it('a request of the former owner releases nobody', async () => {
      const sub = await misplaced();
      t.gateway.addPaymentMethod(sub.customerId, { id: bias(), createdAt: t.clock.now() });
      await h.rows.updateOne({}, { $set: { payerAccountId: new Types.ObjectId(BIA) } });

      await expect(t.undo(ANA)).rejects.toEqual(OWNER_REQUIRED);

      expect(await t.record(sub.id)).toMatchObject({ payerAccountId: BIA, releaseOwedSince: null });
      expect(t.gateway.paymentMethodsOf(sub.customerId)).toContain(bias());
    });

    it('the office passes back to her meanwhile, and she continues: she is not released', async () => {
      const sub = await misplaced();
      const hold = new Hold('before markReleaseOwedIfUnchanged');
      t.listeners.push(hold);
      const { billing } = t.watchedProcess();
      const { as } = t;
      const answer = (async () => billing.undoCancel(await as(BIA)))().catch(
        (error: unknown) => error,
      );
      await hold.arrived;
      await t.passTo(ANA);
      expect(await t.release.ownerChanged(t.officeId)).toBe(true);
      t.addCard(sub.customerId, 'pm_ana_again');
      await t.undo(ANA);

      hold.letGo();

      expect(await answer).toEqual(OWNER_REQUIRED);
      expect(await t.record(sub.id)).toMatchObject({ payerAccountId: ANA, releaseOwedSince: null });
      expect(t.gateway.renew(sub.providerId)).toBe('charged');
    });
  });

  // ---- The provider's page ------------------------------------------------------------------------

  describe('the provider’s page, asked for by the former owner', () => {
    it('the office passed before the call: no page is made', async () => {
      t = h.scenario();
      await t.subscribed();
      await t.passTo(BIA);

      await expect(t.portal(ANA)).rejects.toEqual(OWNER_REQUIRED);

      expect(t.gateway.portalSessions).toEqual([]);
    });

    it('the office passes while the call is on its way: the page is never handed out', async () => {
      t = h.scenario();
      await t.subscribed();
      const hold = new Hold('before createBillingPortalSession');
      t.listeners.push(hold);
      const answer = t.portal(ANA).catch((error: unknown) => error);
      await hold.arrived;
      await t.passTo(BIA);
      hold.letGo();

      expect(await answer).toEqual(OWNER_REQUIRED);
      expect(t.gateway.portalSessions).toHaveLength(1); // made, and shown to nobody
    });
  });

  // ---- Requests of the former owner that cross the change --------------------------------------

  describe('a request of the former owner that crosses the change', () => {
    /** Ana's request waits at `point`; the office passes to Bia, and the release runs, whatever it can do. */
    async function crossing<T>(point: string, request: () => Promise<T>): Promise<unknown> {
      const hold = new Hold(point);
      t.listeners.push(hold);
      const answer = request().then(
        () => 'done',
        (error: unknown) => error,
      );
      await hold.arrived;
      await t.passTo(BIA);
      await t.release.ownerChanged(t.officeId);
      hold.letGo();
      return answer;
    }

    it('undoing the cancellation, checked but not sent: it is refused and nothing resumes', async () => {
      t = h.scenario();
      const sub = await t.subscribed({ cancelAtPeriodEnd: true });
      const process = t.watchedProcess();
      const { as } = t;
      const answer = await crossing('before findInEffectByOffice', async () =>
        process.billing.undoCancel(await as(ANA)),
      );

      expect(answer).toEqual(OWNER_REQUIRED);
      expect(t.gateway.cancelAtPeriodEndChanges).toEqual([]);
      await expectReleased(sub);
    });

    it('undoing the cancellation, already on its way to the provider: the renewal is stopped again', async () => {
      t = h.scenario();
      const sub = await t.subscribed({ cancelAtPeriodEnd: true });

      const answer = await crossing('before setCancelAtPeriodEnd:false', () => t.undo(ANA));

      expect(answer).toEqual(OWNER_REQUIRED);
      expect(t.gateway.cancelAtPeriodEndChanges.map(({ cancel }) => cancel)).toEqual([false, true]);
      await expectReleased(sub);
      expect(t.gateway.renew(sub.providerId)).toBe('ended');
      expect(t.gateway.charges).toEqual([]);
    });

    it('the same, and the provider’s answer is lost: the renewal is stopped again', async () => {
      t = h.scenario();
      const sub = await t.subscribed({ cancelAtPeriodEnd: true });
      t.listeners.push({
        pass: (point) =>
          point === 'after setCancelAtPeriodEnd:false'
            ? Promise.reject(new Error('timed out'))
            : Promise.resolve(),
      });

      const answer = await crossing('before setCancelAtPeriodEnd:false', () => t.undo(ANA));

      expect(answer).toEqual(OWNER_REQUIRED);
      await expectReleased(sub);
    });

    /**
     * Ana's undo is on its way while the office passes to Bia and the release finishes. It then arrives,
     * and `meet` is waiting for what her process does next.
     */
    async function lateUndo(process = t.billing) {
      const sub = await t.subscribed({ cancelAtPeriodEnd: true });
      const sent = new Hold('before setCancelAtPeriodEnd:false');
      t.listeners.push(sent);
      const ctx = await t.as(ANA);
      const answer = process.undoCancel(ctx).catch((error: unknown) => error);
      await sent.arrived;
      await t.passTo(BIA);
      expect(await t.release.ownerChanged(t.officeId)).toBe(true);
      return { sub, answer, arrives: () => sent.letGo() };
    }

    it.each(['setCancelAtPeriodEnd:true', OPEN_INVOICES])(
      'the provider refuses %s while it is undone: the repair finishes it',
      async (call) => {
        t = h.scenario();
        const { sub, answer, arrives } = await lateUndo();
        let refusing = true;
        t.listeners.push({
          pass: (point) =>
            refusing && point === `before ${call}`
              ? Promise.reject(new Error('refused'))
              : Promise.resolve(),
        });

        arrives();

        expect(await answer).toEqual(OWNER_REQUIRED);
        expect(await t.owed()).toBe(1);
        // Invoices that cannot be read do not keep the renewal from being stopped at once.
        const { cancelAtPeriodEnd } = t.gateway.current(sub.providerId);
        expect(cancelAtPeriodEnd).toBe(call === OPEN_INVOICES);
        refusing = false;
        await t.job.runPayerReleases();
        await expectReleased(sub);
        expect(t.gateway.renew(sub.providerId)).toBe('ended');
      },
    );

    it('the process dies right after it is marked: the repair undoes it', async () => {
      t = h.scenario();
      const { sub, arrives } = await lateUndo(t.watchedProcess().billing);
      const dead = new Hold('after markLateRequest'); // never let go
      t.listeners.push(dead);

      arrives();
      await dead.arrived;

      expect(t.gateway.current(sub.providerId).cancelAtPeriodEnd).toBe(false);
      await t.job.runPayerReleases();
      await expectReleased(sub);
    });

    it('a run that had read the provider before it arrived does not finish the release', async () => {
      t = h.scenario();
      const sub = await t.subscribed({ cancelAtPeriodEnd: true });
      const sent = new Hold('before setCancelAtPeriodEnd:false');
      const read = new Hold('before finishRelease');
      t.listeners.push(sent, read);
      const answer = t.undo(ANA).catch((error: unknown) => error);
      await sent.arrived;
      await t.passTo(BIA);
      const { ownerChangedAt } = await t.record(sub.id);
      const run = t.watchedProcess().release.ownerChanged(t.officeId);
      await read.arrived; // it saw nothing left

      sent.letGo();
      expect(await answer).toEqual(OWNER_REQUIRED);
      expect(t.gateway.current(sub.providerId).cancelAtPeriodEnd).toBe(false);
      read.letGo();

      expect(await run).toBe(true); // it starts again, for the newer mark
      await expectReleased(sub);
      expect(await t.record(sub.id)).toMatchObject({ ownerChangedAt }); // nobody changed the owner
    });

    it('the new owner had added a card and not used it: it goes too, and they add it again', async () => {
      t = h.scenario();
      const { sub, answer, arrives } = await lateUndo();
      t.addCard(sub.customerId, 'pm_bia_first');

      arrives();

      expect(await answer).toEqual(OWNER_REQUIRED);
      await expectReleased(sub);
      await expect(t.undo(BIA)).rejects.toEqual(METHOD_REQUIRED);
      await expectNewOwnerContinues(sub);
    });

    it('the new owner is becoming the payer at that moment: asked to try again, not told she is no owner', async () => {
      t = h.scenario();
      const { sub, answer, arrives } = await lateUndo();
      t.addCard(sub.customerId, 'pm_bia_first');
      const storing = new Hold('before setPayer');
      t.listeners.push(storing);
      const { billing } = t.watchedProcess();
      const bia = await t.as(BIA);
      const hers = billing.undoCancel(bia).catch((error: unknown) => error);
      await storing.arrived;

      arrives();
      expect(await answer).toEqual(OWNER_REQUIRED);
      storing.letGo();

      expect(await hers).toEqual(RELEASE_PENDING);
      await expectReleased(sub);
    });

    it('the new owner had already continued: nothing is owed, and nothing is undone', async () => {
      t = h.scenario();
      const sub = await t.subscribed({ cancelAtPeriodEnd: true });
      const answered = new Hold('after setCancelAtPeriodEnd:false');
      t.listeners.push(answered);
      const answer = t.undo(ANA).catch((error: unknown) => error);
      await answered.arrived;
      await t.passTo(BIA);
      expect(await t.release.ownerChanged(t.officeId)).toBe(true);
      await expectNewOwnerContinues(sub);

      answered.letGo();

      expect(await answer).toEqual(OWNER_REQUIRED);
      expect(await t.record(sub.id)).toMatchObject({ payerAccountId: BIA, releaseOwedSince: null });
      expect(t.gateway.paymentMethodsOf(sub.customerId)).toEqual([bias()]);
      expect(t.gateway.current(sub.providerId).cancelAtPeriodEnd).toBe(false);
    });

    it('the plan ended and the new owner bought another one: her card stays', async () => {
      t = h.scenario();
      const sub = await t.subscribed({ cancelAtPeriodEnd: true });
      const answered = new Hold('after setCancelAtPeriodEnd:false');
      t.listeners.push(answered);
      const answer = t.undo(ANA).catch((error: unknown) => error);
      await answered.arrived;
      await t.passTo(BIA);
      expect(await t.release.ownerChanged(t.officeId)).toBe(true);
      expect(t.gateway.renew(sub.providerId)).toBe('ended');
      await t.sync.refresh(sub.id);
      await t.checkout(BIA);
      t.gateway.payCheckout('cs_fake_1', { id: bias(), createdAt: t.clock.now() });

      answered.letGo();

      expect(await answer).toEqual(OWNER_REQUIRED);
      expect(await t.owed()).toBe(0);
      expect(t.gateway.paymentMethodsOf(sub.customerId)).toEqual([bias()]);
    });

    it('an upgrade, quoted but not sent: it is refused and nobody is charged', async () => {
      t = h.scenario();
      t.gateway.chargesUpgrades = true;
      const sub = await t.subscribed();
      const upgrade = await t.upgrade(ANA, 'escritorio-10');

      expect(await crossing('after previewPlanChange', upgrade)).toEqual(OWNER_REQUIRED);

      expect(t.gateway.priceChanges).toEqual([]);
      expect(t.gateway.charges).toEqual([]);
      await expectReleased(sub);
    });

    it('an upgrade already on its way: the card is gone when it arrives, so nobody is charged', async () => {
      t = h.scenario();
      t.gateway.chargesUpgrades = true;
      const sub = await t.subscribed();
      const upgrade = await t.upgrade(ANA, 'escritorio-10');

      expect(await crossing('before changeSubscriptionPrice', upgrade)).toEqual(OWNER_REQUIRED);

      expect(t.gateway.charges).toEqual([]);
      expect(t.gateway.current(sub.providerId).priceId).toBe('price_5');
      await expectReleased(sub);
    });

    it('a downgrade already on its way: it is dropped and the renewal stays stopped', async () => {
      t = h.scenario();
      const sub = await t.subscribed();

      expect(
        await crossing('before scheduleSubscriptionPrice', () => t.change(ANA, 'escritorio-2')),
      ).toEqual(OWNER_REQUIRED);

      await expectReleased(sub);
    });

    it('a request that arrives after it all, with the new owner’s card there: that card is not theirs to use', async () => {
      t = h.scenario();
      const sub = await t.subscribed();
      await t.passTo(BIA);
      await t.release.ownerChanged(t.officeId);
      t.addCard(sub.customerId, 'pm_bia');

      await expect(t.undo(ANA)).rejects.toEqual(OWNER_REQUIRED);

      expect(await t.record(sub.id)).toMatchObject({ payerAccountId: null });
      await expectReleased(sub, { methods: [bias()] });
    });

    describe('a checkout', () => {
      it('whose record was there when the office passed: the page is never handed out', async () => {
        t = h.scenario();
        const old = await t.subscribed({ status: 'canceled' });
        const hold = new Hold('before createOfficeCheckout');
        t.listeners.push(hold);
        const answer = t.checkout(ANA).catch((error: unknown) => error);
        await hold.arrived;
        const [creating] = await t.records();
        await t.madeAt(creating?.id ?? '', t.clock.now()); // under way: younger than 2 minutes
        await t.passTo(BIA);
        // It cannot be closed yet, so it stays owed; the record is not removed under the request.
        expect(await t.release.ownerChanged(t.officeId)).toBe(false);
        expect(await t.records()).toHaveLength(2);

        hold.letGo();

        expect(await answer).toEqual(OWNER_REQUIRED);
        expect(t.gateway.checkoutSessions.get('cs_fake_1')?.state).toBe('expired');
        expect(await t.records()).toHaveLength(1);
        // The plan before it waited for the checkout, so that it is the last to look at the customer.
        expect(await t.owed()).toBe(1);
        t.addCard(old.customerId, 'pm_ana_open_page');
        await t.job.runPayerReleases();
        await expectReleased(old);
      });

      it('whose creation died: it is removed once it is old enough', async () => {
        t = h.scenario();
        const old = await t.subscribed({ status: 'canceled' });
        const hold = new Hold('before createOfficeCheckout');
        t.listeners.push(hold);
        void t.checkout(ANA);
        await hold.arrived; // and never let go
        const [creating] = await t.records();
        await t.madeAt(creating?.id ?? '', t.clock.now());
        await t.passTo(BIA);
        expect(await t.release.ownerChanged(t.officeId)).toBe(false);
        t.addCard(old.customerId, 'pm_ana_open_page'); // 10 minutes later, on a page still open

        await t.job.runPayerReleases();

        expect(await t.records()).toHaveLength(1);
        await expectReleased(old);
      });

      it('that starts after the change: refused before the provider is asked', async () => {
        t = h.scenario();
        const old = await t.subscribed({ status: 'canceled' });
        await t.passTo(BIA);

        await expect(t.checkout(ANA)).rejects.toEqual(OWNER_REQUIRED);

        expect(t.gateway.checkouts).toEqual([]);
        expect(await t.records()).toHaveLength(1);
        await expectReleased(old);
      });

      /** Ana's checkout is stored while the transaction of the change is open: it cannot see the record. */
      async function strayCheckout(): Promise<Subscribed> {
        t = h.scenario();
        const old = await t.subscribed({ status: 'canceled' });
        await h.connection.transaction(async (session) => {
          await h.rows.findOne({}, { session }); // the snapshot of the transaction
          await t.checkout(ANA); // Ana still owns the office for everybody
          await t.release.ownerChanging(t.officeId, session);
        });
        t.members.owns(t.officeId, BIA);
        const [stray] = await t.records();
        expect(stray).toMatchObject({ releaseOwedSince: null, payerAccountId: ANA });
        return old;
      }

      it('stored while the change was being stored: the release finds it and closes it', async () => {
        const old = await strayCheckout();

        expect(await t.release.ownerChanged(t.officeId)).toBe(true);

        expect(t.gateway.checkoutSessions.get('cs_fake_1')?.state).toBe('expired');
        expect(await t.records()).toHaveLength(1);
        await expectReleased(old);
      });

      it('the same, paid before any release ran: the plan stops at the end of the period and the card goes', async () => {
        const { customerId } = await strayCheckout();
        t.clock.advance(4 * MINUTE);
        const card = { id: 'pm_ana_late', createdAt: t.clock.now() };
        const providerId = t.gateway.payCheckout('cs_fake_1', card);
        const [stray] = await t.records();
        const id = stray?.id ?? '';
        await t.sync.handleProviderEvent({
          id: `evt_paid_${t.officeId}`,
          type: 'checkout.completed',
          subscriptionId: providerId,
          subscriptionRef: id,
        });
        t.clock.advance(6 * MINUTE);

        await t.job.runPayerReleases();

        await expectReleased({ id, providerId, customerId });
        expect(t.gateway.renew(providerId)).toBe('ended');
        expect(t.gateway.charges).toHaveLength(1); // the one she made herself
      });
    });
  });

  // ---- The new owner's card -------------------------------------------------------------------

  describe.each([
    ['keeps', false],
    ['clears', true],
  ])('a provider that %s the default of a method that is detached', (_case, clears) => {
    it.each([
      ['the subscription’s', true, false],
      ['the customer’s', false, true],
      ['both', true, true],
    ])(
      '%s: the new owner’s card is the one charged',
      async (_which, ofSubscription, ofCustomer) => {
        t = h.scenario();
        t.gateway.clearsDefaultsOnDetach = clears;
        const sub = await t.subscribed(ofSubscription ? {} : { defaultPaymentMethodId: null });
        const [former] = t.gateway.paymentMethodsOf(sub.customerId);
        if (ofCustomer) t.gateway.customer(sub.customerId).defaultPaymentMethodId = former ?? null;
        await t.passTo(BIA);

        expect(await t.release.ownerChanged(t.officeId)).toBe(true);

        await expectReleased(sub);
        expect(t.gateway.current(sub.providerId).defaultPaymentMethodId).toBeNull();
        await expectNewOwnerContinues(sub);
        expect(t.gateway.customer(sub.customerId).defaultPaymentMethodId).toBe(bias());
      },
    );
  });

  describe('the new owner’s card', () => {
    async function releasedPlan(over: Parameters<Scenario['subscribed']>[0] = {}) {
      t = h.scenario();
      const sub = await t.subscribed(over);
      await t.passTo(BIA);
      expect(await t.release.ownerChanged(t.officeId)).toBe(true);
      return sub;
    }

    it('with none, nothing changes and the answer says so', async () => {
      const sub = await releasedPlan();
      const asked = t.gateway.cancelAtPeriodEndChanges.length;

      await expect(t.undo(BIA)).rejects.toEqual(METHOD_REQUIRED);

      expect(t.gateway.cancelAtPeriodEndChanges).toHaveLength(asked);
      expect(await t.record(sub.id)).toMatchObject({ payerAccountId: null, status: 'CANCELING' });
      expect(await t.view(BIA)).toMatchObject({ paymentMethodRequired: true, canUndoCancel: true });
    });

    it('is kept by every later run, for days, and is the one charged', async () => {
      const sub = await releasedPlan();
      await expectNewOwnerContinues(sub);

      for (let day = 0; day < 3; day += 1) {
        t.clock.advance(DAY);
        await t.job.runPayerReleases();
        await t.job.run();
      }

      expect(t.gateway.paymentMethodsOf(sub.customerId)).toEqual([bias()]);
      expect(t.gateway.current(sub.providerId).cancelAtPeriodEnd).toBe(false);
      expect(t.gateway.renew(sub.providerId)).toBe('charged');
    });

    it('one that the provider did not make a default is made one: a renewal uses nothing else', async () => {
      const sub = await releasedPlan();
      t.addCard(sub.customerId, 'pm_bia');
      expect(t.gateway.customer(sub.customerId).defaultPaymentMethodId).toBeNull();

      await t.undo(BIA);

      expect(t.gateway.customer(sub.customerId).defaultPaymentMethodId).toBe(bias());
    });

    it('two clicks at once: both succeed, one payer', async () => {
      const sub = await releasedPlan();
      t.addCard(sub.customerId, 'pm_bia');

      const answers = await Promise.all([t.undo(BIA), t.undo(BIA)]);

      expect(answers.map(({ status }) => status)).toEqual(['ACTIVE', 'ACTIVE']);
      expect(await t.record(sub.id)).toMatchObject({ payerAccountId: BIA });
    });

    it('the office passes on while the new owner is becoming the payer: they do not stay the payer', async () => {
      const sub = await releasedPlan();
      t.addCard(sub.customerId, 'pm_bia');
      const hold = new Hold('before setPayer');
      t.listeners.push(hold);
      const process = t.watchedProcess();
      const { as } = t;
      const answer = (async () => process.billing.undoCancel(await as(BIA)))().catch(
        (error: unknown) => error,
      );
      await hold.arrived;
      t.clock.advance(MINUTE);
      await t.passTo(CAIO);
      expect(await t.release.ownerChanged(t.officeId)).toBe(true); // all of it, before Bia is stored

      hold.letGo();

      expect(await answer).toEqual(OWNER_REQUIRED);
      expect(await t.record(sub.id)).toMatchObject({ payerAccountId: null });
      await expectReleased(sub, { owner: CAIO });
    });

    it('the same, with the next owner’s card there already: it stays, and nobody else was the payer', async () => {
      const sub = await releasedPlan();
      const waits = new Hold('before retrieveCustomer');
      const stored = new Hold('after setPayer');
      t.listeners.push(waits, stored);
      const process = t.watchedProcess();
      const { as } = t;
      const answer = (async () => process.billing.undoCancel(await as(BIA)))().catch(
        (error: unknown) => error,
      );
      await waits.arrived; // Bia's request asks the provider
      t.clock.advance(MINUTE);
      await t.passTo(CAIO);
      expect(await t.release.ownerChanged(t.officeId)).toBe(true);
      t.addCard(sub.customerId, 'pm_caio');

      waits.letGo();
      await stored.arrived;

      expect(await t.record(sub.id)).toMatchObject({ payerAccountId: null });
      expect(await t.undo(CAIO)).toMatchObject({ status: 'ACTIVE', paymentMethodRequired: false });
      stored.letGo();
      expect(await answer).toEqual(OWNER_REQUIRED);
      expect(await t.record(sub.id)).toMatchObject({ payerAccountId: CAIO });
      expect(t.gateway.paymentMethodsOf(sub.customerId)).toEqual([`pm_caio_${t.officeId}`]);
      expect(t.gateway.renew(sub.providerId)).toBe('charged');
    });

    it('an event of the provider meanwhile does not make the owner’s request fail', async () => {
      const sub = await releasedPlan();
      t.addCard(sub.customerId, 'pm_bia');
      const hold = new Hold('before setPayer');
      t.listeners.push(hold);
      const { billing } = t.watchedProcess();
      const { as } = t;
      const answer = (async () => billing.undoCancel(await as(BIA)))();
      await hold.arrived;
      await t.sync.refresh(sub.id);

      hold.letGo();

      expect(await answer).toMatchObject({ status: 'ACTIVE' });
      expect(await t.record(sub.id)).toMatchObject({ payerAccountId: BIA });
    });

    it('an upgrade and a downgrade ask for it too, and use it', async () => {
      const sub = await releasedPlan();
      t.gateway.chargesUpgrades = true;
      // Somebody resumed the plan at the provider by hand: it renews, and nobody pays yet.
      t.gateway.setSubscription({
        ...t.gateway.current(sub.providerId),
        cancelAtPeriodEnd: false,
      });
      await t.sync.refresh(sub.id);
      const upgrade = await t.upgrade(BIA, 'escritorio-10');

      await expect(upgrade()).rejects.toEqual(METHOD_REQUIRED);
      await expect(t.change(BIA, 'escritorio-2')).rejects.toEqual(METHOD_REQUIRED);
      expect(t.gateway.priceChanges).toEqual([]);
      expect(t.gateway.scheduledChanges).toEqual([]);

      t.addCard(sub.customerId, 'pm_bia');
      await (
        await t.upgrade(BIA, 'escritorio-10')
      )();

      expect(t.gateway.charges).toEqual([
        { subscriptionId: sub.providerId, paymentMethodId: bias() },
      ]);
      expect(await t.record(sub.id)).toMatchObject({
        payerAccountId: BIA,
        planCode: 'escritorio-10',
      });
    });

    it('a downgrade that the former owner had scheduled can be scheduled again on the same day', async () => {
      t = h.scenario();
      const sub = await t.subscribed();
      await t.change(ANA, 'escritorio-2');
      await t.passTo(BIA);
      await t.release.ownerChanged(t.officeId);
      t.addCard(sub.customerId, 'pm_bia');
      await t.undo(BIA);

      expect(await t.change(BIA, 'escritorio-2')).toMatchObject({
        scheduledChange: { planCode: 'escritorio-2' },
      });
    });
  });

  // ---- Cancelling while it is owed ------------------------------------------------------------

  describe('the new owner cancels while the release is owed: neither undoes the other', () => {
    it.each([
      ['with the refund of the 7 days', 2, 'LAPSED', 1],
      ['at the end of the period', 9, 'CANCELING', 0],
    ])('%s', async (_case, paidDaysAgo, status, refunds) => {
      for (const point of ['before retrieveCustomer', 'before setCancelAtPeriodEnd:true']) {
        t = h.scenario();
        const sub = await t.subscribed({}, { paidDaysAgo });
        const hold = new Hold(point);
        t.listeners.push(hold);
        await t.passTo(BIA);
        const running = t.release.ownerChanged(t.officeId);
        await hold.arrived;

        const cancelled = await t.cancel(BIA);
        hold.letGo();
        await running;
        await t.job.runPayerReleases();

        expect(cancelled.status).toBe(status);
        expect(await t.record(sub.id)).toMatchObject({ status });
        expect(t.gateway.refunds).toHaveLength(refunds);
        await expectReleased(sub);
      }
    });
  });

  // ---- The repair -----------------------------------------------------------------------------

  describe('the repair', () => {
    it('every 10 minutes: writes nothing with nothing owed, and does what is owed once for two replicas', async () => {
      t = h.scenario();
      const sub = await t.subscribed();
      await t.job.runPayerReleases();
      expect(t.runs).toEqual([]);
      expect(await h.connection.collection('paymentEvents').countDocuments()).toBe(0);
      await t.passTo(BIA);

      await Promise.all([t.job.runPayerReleases(), t.job.runPayerReleases()]);

      await expectReleased(sub);
      expect(t.runs).toEqual(['subscriptions-payer-release ok']);
    });

    it('offices that can never be finished do not keep the others waiting', async () => {
      t = h.scenario();
      const sub = await t.subscribed();
      // Two records each, whose subscription the provider does not know, owed since the day before.
      const yesterday = new Date(NOW.getTime() - DAY);
      const stuck = Array.from({ length: RELEASE_BATCH_SIZE }, () => new Types.ObjectId());
      const template = await t.raw(sub.id);
      await h.rows.insertMany(
        stuck.flatMap((officeId) =>
          [1, 2].map((n) => ({
            ...template,
            _id: new Types.ObjectId(),
            officeId,
            stripeSubscriptionId: `sub_unknown_${officeId.toHexString()}_${n}`,
            stripeCustomerId: `cus_unknown_${officeId.toHexString()}`,
            status: 'LAPSED',
            releaseOwedSince: yesterday,
          })),
        ),
      );
      let down = true;
      t.listeners.push({
        pass: () => (down ? Promise.reject(new Error('unreachable')) : Promise.resolve()),
      });
      await t.passTo(BIA);
      expect(await t.release.ownerChanged(t.officeId)).toBe(false); // it failed once
      down = false;

      for (let tick = 0; tick < 2; tick += 1) {
        t.clock.advance(10 * MINUTE);
        await t.job.runPayerReleases();
      }

      await expectReleased(sub);
      expect(await h.rows.countDocuments({ releaseOwedSince: { $exists: true } })).toBe(
        2 * RELEASE_BATCH_SIZE,
      );
    });

    it('many records of one office count as one', async () => {
      t = h.scenario();
      const sub = await t.subscribed();
      const template = await t.raw(sub.id);
      await h.rows.insertMany(
        Array.from({ length: 3 }, (_, n) => ({
          ...template,
          _id: new Types.ObjectId(),
          stripeSubscriptionId: `sub_old_${n}`,
          status: 'LAPSED',
        })),
      );
      await t.passTo(BIA);
      const other = new Types.ObjectId();
      await h.rows.insertOne({
        ...template,
        _id: new Types.ObjectId(),
        officeId: other,
        stripeSubscriptionId: 'sub_other',
        releaseOwedSince: new Date(NOW.getTime() + HOUR),
      });

      expect(await h.repository.findOfficesOwingRelease(2)).toEqual([
        t.officeId,
        other.toHexString(),
      ]);
    });

    it('the daily run does it too, and what it cannot finish counts as failed', async () => {
      t = h.scenario();
      const sub = await t.subscribed();
      t.gateway.addCustomer(sub.customerId, { hasLegacySource: true });
      await t.passTo(BIA);

      expect(await t.job.run()).toMatchObject({ releasesFinished: 0, failed: 1 });
      expect(t.runs).toEqual(['subscriptions-reconcile PARTIAL_FAILURE']);

      t.gateway.customer(sub.customerId).hasLegacySource = false; // removed by hand
      t.clock.advance(DAY);
      expect(await t.job.run()).toMatchObject({ releasesFinished: 1, failed: 0 });
      await expectReleased(sub);
    });
  });
});
