// SPEC-012 BR-012-31, SPEC-011 BR-011-39 (TS-24): what releasing the former payer of an office's plan
// still has to do, who may charge, and which payment method a renewal really uses. Hand-written cases.
import { describe, expect, it } from 'vitest';
import {
  type CustomerFacts,
  formerPayerMethods,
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
    changedAt: CHANGED,
    firstPaidAt: PAID_BEFORE,
    ...over,
  });
const NOTHING = {
  stopRenewal: false,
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

  it('a payment method is needed with no payer or with a release owed in the office', () => {
    expect(needsPaymentMethod({ payerAccountId: ANA }, false)).toBe(false);
    expect(needsPaymentMethod({ payerAccountId: null }, false)).toBe(true);
    expect(needsPaymentMethod({ payerAccountId: ANA }, true)).toBe(true);
  });

  it('is overdue only after more than one hour', () => {
    expect(isOverdue(CHANGED, at('13:00:00.000'))).toBe(false);
    expect(isOverdue(CHANGED, at('13:00:00.001'))).toBe(true);
  });
});

describe('BR-012-31: the payment methods of the former payer', () => {
  it('are those made until the change, and 5 s after it: the two clocks may differ', () => {
    const methods = [
      card('before', at('11:59:59.000')),
      card('same', CHANGED),
      card('tolerated', at('12:00:05.000')),
      card('after', at('12:00:06.000')),
    ];

    expect(formerPayerMethods(methods, { changedAt: CHANGED, firstPaidAt: PAID_BEFORE })).toEqual([
      'before',
      'same',
      'tolerated',
    ]);
    expect(formerPayerMethods(methods, { changedAt: CHANGED, firstPaidAt: null })).toEqual([
      'before',
      'same',
      'tolerated',
    ]);
  });

  it('a checkout of theirs paid AFTER the change was paid with theirs, made meanwhile', () => {
    const methods = [card('typed at the checkout', at('12:07:58.000')), BIAS];

    expect(
      formerPayerMethods(methods, { changedAt: CHANGED, firstPaidAt: at('12:08:00.000') }),
    ).toEqual(['typed at the checkout']);
  });
});

describe('BR-012-31: what is left, by what the provider says now', () => {
  it('nothing: renewal stopped, no old method, the present owner on the customer', () => {
    expect(left({ customer: customer({ paymentMethods: [BIAS] }) })).toEqual(NOTHING);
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

  it('the former payer’s methods, and never the new owner’s', () => {
    const work = left({ customer: customer({ paymentMethods: [ANAS, BIAS] }) });

    expect(work).toEqual({ ...NOTHING, detach: ['pm_ana'] });
    expect(isNothingLeft(work)).toBe(false);
  });

  it('a default that points to a method that is gone; one that is still there is not touched', () => {
    const gone = left({
      subscription: subscription({ defaultPaymentMethodId: 'pm_ana' }),
      customer: customer({ paymentMethods: [BIAS], defaultPaymentMethodId: 'pm_ana' }),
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
        subscription: subscription({ defaultPaymentMethodId: 'pm_bia' }),
        customer: customer({ paymentMethods: [BIAS], defaultPaymentMethodId: 'pm_bia' }),
      }),
    ).toEqual(NOTHING);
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
