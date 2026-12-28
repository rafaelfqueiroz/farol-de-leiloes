// SPEC-012 BR-012-31 (ADR-005): what the release of a former payer logs and raises, the bounds it keeps,
// and the checkouts it cannot close yet (hand-written fakes, TS-03). What it does at the provider, step
// by step and at the same moment as other requests, is in test/integration/payer-release.spec.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureException } from '@sentry/nestjs';
import { aProviderSubscription } from '../../test/builders/provider-subscription.builder.js';
import { FakeClock, HOUR, MINUTE, SECOND } from '../../test/fakes/fake-clock.js';
import { FakeOfficeMembers } from '../../test/fakes/fake-office-members.js';
import { FakePaymentGateway } from '../../test/fakes/fake-payment-gateway.js';
import { FakeSubscriptionsRepository } from '../../test/fakes/fake-subscriptions-repository.js';
import { expectNoneLogged, spyOnLogger } from '../../test/support/logger-spy.js';
import { OfficeOwnerChangeRegistry } from '../offices/office-owner-change.registry.js';
import { STRIPE_WORST_CASE_MS } from '../payments/adapters/stripe-payment-gateway.js';
import { PayerReleaseService, RELEASE_LEASE_MS } from './payer-release.service.js';
import type { SubscriptionsRepository } from './subscriptions.repository.js';
import type { SubscriptionsService } from './subscriptions.service.js';

vi.mock('@sentry/nestjs', () => ({ captureException: vi.fn() }));

const NOW = new Date('2026-11-18T12:00:00.000Z');
const OFFICE = '64b7f00000000000000000b1';
const FORMER = '64b7f00000000000000000a1';
const OWNER = '64b7f00000000000000000a2';
const PROVIDER_WORDS = 'No such customer: ana@example.test, card 4242';

function build() {
  const clock = new FakeClock(NOW);
  const gateway = new FakePaymentGateway();
  const subscriptions = new FakeSubscriptionsRepository(() => clock.now());
  const members = new FakeOfficeMembers().owns(OFFICE, OWNER);
  const registry = new OfficeOwnerChangeRegistry();
  const refreshed: string[] = [];
  const sync = {
    // As the real one: our record follows the provider.
    refresh: (id: string) => {
      refreshed.push(id);
      const row = subscriptions.rows.get(id);
      if (row?.stripeSubscriptionId) {
        row.cancelAtPeriodEnd = gateway.current(row.stripeSubscriptionId).cancelAtPeriodEnd;
      }
      return Promise.resolve(subscriptions.get(id));
    },
  } as unknown as SubscriptionsService;
  const release = new PayerReleaseService(
    registry,
    subscriptions as unknown as SubscriptionsRepository,
    sync,
    gateway,
    members,
    clock,
  );

  /** A plan in effect that the former owner pays, or a checkout of theirs, in an office that passed. */
  async function owed(options: { sessionId?: string; subscribed?: boolean } = {}) {
    const { id } = await subscriptions.createPending({
      buyerUserId: FORMER,
      planId: '64b7f00000000000000000c5',
      planCode: 'escritorio-5',
      activeJourneyLimit: 5,
      officeId: OFFICE,
      ...(options.sessionId === undefined ? {} : { checkoutSessionId: options.sessionId }),
    });
    const row = subscriptions.rows.get(id);
    if (!row) throw new Error('no row');
    row.createdAt = clock.now();
    if (options.subscribed !== false) {
      const provider = aProviderSubscription({ id: 'sub_1', subscriptionRef: id });
      gateway.setSubscription(provider);
      Object.assign(row, {
        status: 'ACTIVE',
        stripeSubscriptionId: 'sub_1',
        stripeCustomerId: provider.customerId,
      });
    }
    await subscriptions.markReleaseOwed(OFFICE, clock.now());
    return id;
  }
  const levels = () => ({
    warned: vi.mocked(release['logger'].warn).mock.calls.length,
    failed: vi.mocked(release['logger'].error).mock.calls.length,
  });
  return { clock, gateway, subscriptions, members, registry, release, refreshed, owed, levels };
}

describe('PayerReleaseService', () => {
  let logger: ReturnType<typeof spyOnLogger>;
  beforeEach(() => {
    logger = spyOnLogger();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.mocked(captureException).mockClear();
  });

  it('answers for the plan from the moment it exists', () => {
    const t = build();

    expect(t.registry.listener()).toBe(t.release);
  });

  it('holds a record for longer than any one call of the payment port can last', () => {
    // The longest, dropping a schedule, is three requests.
    expect(RELEASE_LEASE_MS).toBeGreaterThan(3 * STRIPE_WORST_CASE_MS);
  });

  it('SC-15: a failure is a warning with ids and a code, and none of the provider’s words', async () => {
    const t = build();
    const id = await t.owed();
    t.gateway.onCall = () => Promise.reject(new Error(PROVIDER_WORDS));

    expect(await t.release.ownerChanged(OFFICE)).toBe(false);

    expect(t.levels()).toEqual({ warned: 1, failed: 0 });
    expect(logger.loggedText()).toContain(id);
    expectNoneLogged(logger.loggedText(), [PROVIDER_WORDS, 'ana@', '4242', OWNER, FORMER]);
    expect(captureException).not.toHaveBeenCalled();
  });

  it('owed for more than an hour it is an error, in the log and in Sentry, again without those words', async () => {
    const t = build();
    await t.owed();
    t.gateway.onCall = () => Promise.reject(new Error(PROVIDER_WORDS));
    t.clock.advance(HOUR);
    await t.release.ownerChanged(OFFICE);
    expect(t.levels()).toEqual({ warned: 1, failed: 0 }); // exactly one hour is not more

    t.clock.advance(SECOND);
    await t.release.ownerChanged(OFFICE);

    expect(t.levels()).toEqual({ warned: 1, failed: 1 });
    expect(logger.loggedText()).toContain(`Owed since ${NOW.toISOString()}`);
    expectNoneLogged(logger.loggedText(), [PROVIDER_WORDS]);
    expect(captureException).toHaveBeenCalledTimes(1);
    const [error, context] = vi.mocked(captureException).mock.calls[0] ?? [];
    expect(error).toMatchObject({ name: 'PayerReleaseOverdueError' });
    expect(String(error)).not.toContain('4242');
    expect(context).toEqual({ tags: { jobName: 'subscriptions-payer-release' } });
  });

  it('never throws: with our own database away it answers that it is not finished', async () => {
    const t = build();
    t.subscriptions.findReleaseOwed = () => Promise.reject(new Error('down'));

    expect(await t.release.ownerChanged(OFFICE)).toBe(false);
  });

  it('a payment source of the old kind is for a person to remove: the rest is done, and it stays owed', async () => {
    const t = build();
    const id = await t.owed();
    const { customerId } = t.gateway.current('sub_1');
    t.gateway.addCustomer(customerId, { hasLegacySource: true });

    expect(await t.release.ownerChanged(OFFICE)).toBe(false);

    expect(logger.loggedText()).toContain('LEGACY_SOURCE');
    expect(t.gateway.current('sub_1').cancelAtPeriodEnd).toBe(true);
    expect(t.gateway.customer(customerId).holder).toMatchObject({ accountId: OWNER });
    expect(t.subscriptions.get(id).releaseOwedSince).toEqual(NOW);
  });

  it('a step that the provider answers and does not do is not done: it stays owed', async () => {
    const t = build();
    const id = await t.owed();
    t.gateway.setCancelAtPeriodEnd = () => Promise.resolve(); // it says yes

    expect(await t.release.ownerChanged(OFFICE)).toBe(false);

    expect(logger.loggedText()).toContain('NOT_CONFIRMED');
    expect(t.subscriptions.get(id).releaseOwedSince).toEqual(NOW);
  });

  it('a subscription whose first payment is being decided waits for it', async () => {
    const t = build();
    await t.owed();
    t.gateway.setSubscription({ ...t.gateway.current('sub_1'), status: 'incomplete' });

    expect(await t.release.ownerChanged(OFFICE)).toBe(false);

    expect(logger.loggedText()).toContain('CHECKOUT_UNDER_WAY');
  });

  describe('a checkout that is not a subscription yet', () => {
    it('being created: never removed while it may still get its session', async () => {
      const t = build();
      const id = await t.owed({ subscribed: false });

      expect(await t.release.ownerChanged(OFFICE)).toBe(false);

      expect(logger.loggedText()).toContain('CHECKOUT_UNDER_WAY');
      expect(t.subscriptions.get(id).releaseOwedSince).toEqual(NOW);
      t.clock.advance(10 * MINUTE);
      expect(await t.release.ownerChanged(OFFICE)).toBe(true);
      expect(t.subscriptions.rows.size).toBe(0);
    });

    it('whose session does not close stays, and so does the release', async () => {
      const t = build();
      const id = await t.owed({ subscribed: false, sessionId: 'cs_1' });
      t.gateway.checkoutSessions.set('cs_1', { state: 'open', subscriptionId: null });
      t.gateway.expireCheckoutSession = () => Promise.resolve('expired');

      expect(await t.release.ownerChanged(OFFICE)).toBe(false);

      expect(logger.loggedText()).toContain('CHECKOUT_NOT_CLOSED');
      expect(t.subscriptions.get(id).releaseOwedSince).toEqual(NOW);
    });
  });
});
