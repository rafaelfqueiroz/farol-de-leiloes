// SPEC-011 BR-011-43, SPEC-012 BR-012-31: how the plan stands, for who is about to change the owner.
import { describe, expect, it } from 'vitest';
import { type OutlookFacts, planOutlook } from './plan-outlook.js';

const PAID = new Date('2099-01-01T12:00:00.000Z');
const END = new Date('2099-04-01T12:00:00.000Z');
const sub = (over: Partial<OutlookFacts> = {}): OutlookFacts => ({
  status: 'ACTIVE',
  firstPaidAt: PAID,
  createdAt: PAID,
  currentPeriodEnd: END,
  ...over,
});
const NONE = { plan: 'none', paidUntil: null, openCheckout: false };

describe('planOutlook', () => {
  it.each<[string, OutlookFacts[], object]>([
    ['no subscription', [], {}],
    [
      'in effect, and paid until the end of its period',
      [sub()],
      { plan: 'in_effect', paidUntil: END },
    ],
    [
      'in effect, with a period that is not stored',
      [sub({ currentPeriodEnd: null })],
      { plan: 'in_effect' },
    ],
    [
      'cancelled, in effect until the end of its period',
      [sub({ status: 'CANCELING' })],
      { plan: 'cancelled', paidUntil: END },
    ],
    // The provider opens the new period before its charge is paid: its end is no paid date.
    [
      'a renewal that failed: no paid date',
      [sub({ status: 'PAST_DUE' })],
      { plan: 'charge_failed' },
    ],
    ['ended', [sub({ status: 'LAPSED' })], { plan: 'ended' }],
    ['ended and never paid', [sub({ status: 'LAPSED', firstPaidAt: null })], {}],
    [
      'only a checkout',
      [sub({ status: 'PENDING', firstPaidAt: null, currentPeriodEnd: null })],
      { openCheckout: true },
    ],
    [
      'ended, with a checkout for a new one',
      [sub({ status: 'PENDING', firstPaidAt: null }), sub({ status: 'LAPSED' })],
      { plan: 'ended', openCheckout: true },
    ],
  ])('%s', (_label, subscriptions, expected) => {
    expect(planOutlook(subscriptions)).toEqual({ ...NONE, ...expected });
  });
});
