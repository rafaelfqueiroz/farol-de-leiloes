// SPEC-012 BR-012-31, SPEC-011 BR-011-39 (TS-24): what releasing the former payer of an office's plan
// still has to do, who may charge, and which payment method a renewal really uses. Hand-written cases.
import { describe, expect, it } from 'vitest';
import {
  type CustomerFacts,
  isNothingLeft,
  isOverdue,
  isReleaseOwed,
  isStoredCopyBehind,
  leftToRelease,
  mayCharge,
  methodForRenewal,
  needsPaymentMethod,
  type SubscriptionFacts,
} from './payer-release.js';

const CHANGED = new Date('2026-03-10T12:00:00.000Z');
const at = (iso: string) => new Date(`2026-03-10T${iso}Z`);
const ANA = '64b7f0000000000000000b01';
const BIA = '64b7f0000000000000000b02';
const PAID_BEFORE = new Date('2026-02-01T12:00:00.000Z');

const card = (id: string, createdAt: Date) => ({ id, createdAt });
const ANAS = card('pm_ana', PAID_BEFORE);
const BIAS = card('pm_bia', at('12:30:00.000'));

const customer = (over: Partial<CustomerFacts> = {}): CustomerFacts => ({
  accountId: BIA,
  hasOtherPersonalData: false,
  paymentMethods: [],
  defaultPaymentMethodId: null,
  hasLegacySource: false,
  ...over,
});
const subscription = (over: Partial<SubscriptionFacts> = {}): SubscriptionFacts => ({
  status: 'active',
  cancelAtPeriodEnd: true,
  scheduledPriceId: null,
  defaultPaymentMethodId: null,
  ...over,
});
const left = (over: Partial<Parameters<typeof leftToRelease>[0]> = {}) =>
  leftToRelease({
    subscription: subscription(),
    customer: customer(),
    ownerId: BIA,
    openInvoices: [],
    ...over,
  });
const NOTHING = {
  stopRenewal: false,
  voidInvoices: [],
  detach: [],
  clearSubscriptionDefault: false,
  clearCustomerDefault: false,
  writeOwner: false,
  legacySource: false,
};

describe('BR-012-31: what is owed, and who may charge', () => {
  it('owed means that the mark is there, and nothing else', () => {
    expect(isReleaseOwed({ payerAccountId: ANA, releaseOwedSince: CHANGED })).toBe(true);
    expect(isReleaseOwed({ payerAccountId: null, releaseOwedSince: CHANGED })).toBe(true);
    expect(isReleaseOwed({ payerAccountId: ANA, releaseOwedSince: null })).toBe(false);
    expect(isReleaseOwed({ payerAccountId: null, releaseOwedSince: null })).toBe(false);
  });

  it.each([
    ['the payer, nothing owed', ANA, null, true],
    ['another account', BIA, null, false],
    ['nobody pays', null, null, false],
    ['the payer while the release is owed', ANA, CHANGED, false],
  ])('%s: may charge = %s', (_case, payerAccountId, releaseOwedSince, may) => {
    expect(mayCharge({ payerAccountId, releaseOwedSince }, ANA)).toBe(may);
  });

  it.each(['ACTIVE', 'PAST_DUE', 'CANCELING'] as const)(
    'a plan that is %s needs a payment method with no payer or with a release owed in the office',
    (status) => {
      expect(needsPaymentMethod({ status, payerAccountId: ANA }, false)).toBe(false);
      expect(needsPaymentMethod({ status, payerAccountId: null }, false)).toBe(true);
      expect(needsPaymentMethod({ status, payerAccountId: ANA }, true)).toBe(true);
    },
  );

  it('one that is not in effect needs none: no payment method continues it', () => {
    expect(needsPaymentMethod({ status: 'LAPSED', payerAccountId: null }, true)).toBe(false);
    expect(needsPaymentMethod({ status: 'PENDING', payerAccountId: null }, true)).toBe(false);
  });

  it('is overdue only after more than one hour', () => {
    expect(isOverdue(CHANGED, at('13:00:00.000'))).toBe(false);
    expect(isOverdue(CHANGED, at('13:00:00.001'))).toBe(true);
  });
});

describe('BR-012-31: the unpaid invoices of an upgrade', () => {
  it('are those of a change of plan, and never the one of a renewal', () => {
    const invoices = [
      { id: 'in_upgrade', reason: 'subscription_update' },
      { id: 'in_renewal', reason: 'subscription_cycle' },
      { id: 'in_first', reason: 'subscription_create' },
      { id: 'in_by_hand', reason: 'other' },
    ];

    expect(left({ openInvoices: invoices }).voidInvoices).toEqual(['in_upgrade']);
    expect(left({ openInvoices: [] }).voidInvoices).toEqual([]);
  });

  it('keep the release from being done', () => {
    const work = left({
      openInvoices: [{ id: 'in_upgrade', reason: 'subscription_update' }],
    });

    expect(work).toEqual({ ...NOTHING, voidInvoices: ['in_upgrade'] });
    expect(isNothingLeft(work)).toBe(false);
  });
});

describe('BR-012-31: what is left, by what the provider says now', () => {
  it('nothing: renewal stopped, no payment method, the present owner on the customer', () => {
    expect(left()).toEqual(NOTHING);
    expect(isNothingLeft(left())).toBe(true);
  });

  it.each([
    ['a plan that renews', { cancelAtPeriodEnd: false }, true],
    ['one whose charge failed', { status: 'past_due', cancelAtPeriodEnd: false }, true],
    ['one in trial', { status: 'trialing', cancelAtPeriodEnd: false }, true],
    ['a downgrade still scheduled', { scheduledPriceId: 'price_2' }, true],
    ['one already cancelling', {}, false],
    ['one that ended', { status: 'canceled', cancelAtPeriodEnd: false }, false],
    ['one never paid', { status: 'incomplete_expired', cancelAtPeriodEnd: false }, false],
  ] as const)('%s: stop the renewal = %s', (_case, over, stopRenewal) => {
    const work = left({ subscription: subscription(over) });

    expect(work).toEqual({ ...NOTHING, stopRenewal });
    expect(isNothingLeft(work)).toBe(!stopRenewal);
  });

  it('every payment method, whatever its date: one made after the change came from a page left open', () => {
    const later = card('pm_later', at('12:30:00.000'));
    const work = left({ customer: customer({ paymentMethods: [ANAS, later] }) });

    expect(work).toEqual({ ...NOTHING, detach: ['pm_ana', 'pm_later'] });
    expect(isNothingLeft(work)).toBe(false);
  });

  it('a default that points to a method that is gone; one that still points to a method waits for it', () => {
    const gone = left({
      subscription: subscription({ defaultPaymentMethodId: 'pm_ana' }),
      customer: customer({ defaultPaymentMethodId: 'pm_ana' }),
    });
    expect(gone).toEqual({
      ...NOTHING,
      clearSubscriptionDefault: true,
      clearCustomerDefault: true,
    });
    expect(isNothingLeft(gone)).toBe(false);
    expect(isNothingLeft({ ...gone, clearSubscriptionDefault: false })).toBe(false);

    expect(
      left({
        subscription: subscription({ defaultPaymentMethodId: 'pm_ana' }),
        customer: customer({ paymentMethods: [ANAS], defaultPaymentMethodId: 'pm_ana' }),
      }),
    ).toEqual({ ...NOTHING, detach: ['pm_ana'] });
  });

  it('a default of a subscription that ended is left alone: it charges nothing', () => {
    expect(
      left({
        subscription: subscription({ status: 'canceled', defaultPaymentMethodId: 'pm_ana' }),
      }),
    ).toEqual(NOTHING);
  });

  it.each([
    ['the former owner is still on the customer', { accountId: ANA }, BIA, true],
    ['another personal field is still there', { hasOtherPersonalData: true }, BIA, true],
    ['the office has no owner, and the former one is there', { accountId: ANA }, null, true],
    ['the office has no owner, and nobody is there', { accountId: null }, null, false],
  ])('%s: write the owner = %s', (_case, over, ownerId, writeOwner) => {
    const work = left({ customer: customer(over), ownerId });

    expect(work).toEqual({ ...NOTHING, writeOwner });
    expect(isNothingLeft(work)).toBe(!writeOwner);
  });

  it('a payment source of the old kind can only be removed by hand: never done', () => {
    const work = left({ customer: customer({ hasLegacySource: true }) });

    expect(work).toEqual({ ...NOTHING, legacySource: true });
    expect(isNothingLeft(work)).toBe(false);
  });

  it('a record with no subscription, or whose customer was deleted at the provider', () => {
    expect(left({ subscription: null, customer: null })).toEqual(NOTHING);
    expect(left({ customer: null })).toEqual(NOTHING);
    expect(
      left({ subscription: subscription({ defaultPaymentMethodId: 'pm_ana' }), customer: null }),
    ).toEqual({ ...NOTHING, clearSubscriptionDefault: true });
  });
});

describe('BR-012-31: whether our record already says what the provider does', () => {
  const stored = { cancelAtPeriodEnd: true, scheduledPlanId: null };

  it.each([
    ['the same', stored, subscription(), false],
    ['the stop not stored yet', { ...stored, cancelAtPeriodEnd: false }, subscription(), true],
    [
      'a downgrade dropped, still stored',
      { ...stored, scheduledPlanId: 'x' },
      subscription(),
      true,
    ],
    [
      'a downgrade in both',
      { ...stored, scheduledPlanId: 'x' },
      subscription({ scheduledPriceId: 'price_2' }),
      false,
    ],
  ])('%s: behind = %s', (_case, record, provider, behind) => {
    expect(isStoredCopyBehind(record, provider)).toBe(behind);
  });
});

describe('BR-012-31: the method a renewal really uses', () => {
  const CIA = card('pm_newest', at('15:00:00.000'));

  it('none: the owner has to add one', () => {
    expect(methodForRenewal(customer(), null)).toEqual({ state: 'none' });
    expect(methodForRenewal(customer(), 'pm_gone')).toEqual({ state: 'none' });
  });

  it.each([
    ['the subscription’s default', 'pm_bia', null],
    ['the subscription’s default, before the customer’s', 'pm_bia', 'pm_gone'],
    ['the customer’s default', null, 'pm_bia'],
  ])('ready: %s', (_case, subscriptionDefault, defaultPaymentMethodId) => {
    expect(
      methodForRenewal(
        customer({ paymentMethods: [BIAS], defaultPaymentMethodId }),
        subscriptionDefault,
      ),
    ).toEqual({ state: 'ready' });
  });

  it('a method that is no default would not be used: the newest becomes the customer’s', () => {
    expect(methodForRenewal(customer({ paymentMethods: [CIA, BIAS] }), null)).toEqual({
      state: 'fix',
      clearSubscriptionDefault: false,
      customerDefault: 'pm_newest',
    });
    expect(
      methodForRenewal(
        customer({ paymentMethods: [BIAS, CIA], defaultPaymentMethodId: 'pm_gone' }),
        null,
      ),
    ).toEqual({ state: 'fix', clearSubscriptionDefault: false, customerDefault: 'pm_newest' });
  });

  it('a subscription default that is gone hides the customer’s: it is cleared', () => {
    expect(
      methodForRenewal(
        customer({ paymentMethods: [BIAS], defaultPaymentMethodId: 'pm_bia' }),
        'pm_gone',
      ),
    ).toEqual({ state: 'fix', clearSubscriptionDefault: true, customerDefault: null });
    expect(methodForRenewal(customer({ paymentMethods: [BIAS] }), 'pm_gone')).toEqual({
      state: 'fix',
      clearSubscriptionDefault: true,
      customerDefault: 'pm_bia',
    });
  });
});
