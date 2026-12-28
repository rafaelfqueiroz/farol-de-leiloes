// TS-03: the fake provider answers the same of an invoice in its two reads (BR-012-29, BR-012-31).
import { describe, expect, it } from 'vitest';
import { aProviderSubscription } from '../builders/provider-subscription.builder.js';
import { FakePaymentGateway } from '../fakes/fake-payment-gateway.js';

describe('FakePaymentGateway: the invoices of a subscription', () => {
  it('the open ones are those of the whole list, after each thing that can happen to one', async () => {
    const gateway = new FakePaymentGateway();
    gateway.setSubscription(aProviderSubscription({ id: 'sub_1' }));
    const agreed = async () => {
      const all = await gateway.listSubscriptionInvoices('sub_1');
      const open = await gateway.listOpenInvoices('sub_1');
      expect(open).toEqual(
        all.filter(({ status }) => status === 'open').map(({ id, reason }) => ({ id, reason })),
      );
      return open;
    };

    expect(await agreed()).toEqual([]);
    gateway.renew('sub_1'); // no card: it stays unpaid
    const change = { subscriptionId: 'sub_1', priceId: 'price_10', idempotencyKey: 'k' };
    await gateway.changeSubscriptionPrice({ ...change, prorationDate: new Date(0) });
    const [upgrade, renewal] = await agreed();
    expect([upgrade?.reason, renewal?.reason]).toEqual([
      'subscription_update',
      'subscription_cycle',
    ]);
    await gateway.voidInvoice(upgrade?.id ?? '');
    expect(await agreed()).toEqual([renewal]);
  });
});
