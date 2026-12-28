// TS-03: the fake provider answers the same of an invoice in its two reads (BR-012-29, BR-012-31), and
// is as strict as the provider about schedules and repeated keys (BR-012-17, BR-012-19).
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

describe('FakePaymentGateway: a scheduled change and the stop of the renewal', () => {
  const stop = { subscriptionId: 'sub_1', cancel: true };

  /** A downgrade was scheduled, and the renewal that applies it has passed. */
  async function downgraded() {
    const gateway = new FakePaymentGateway();
    gateway.setSubscription(aProviderSubscription({ id: 'sub_1' }));
    await gateway.scheduleSubscriptionPrice({
      subscriptionId: 'sub_1',
      priceId: 'price_2',
      idempotencyKey: 'schedule',
    });
    gateway.renew('sub_1');
    return gateway;
  }

  it('the schedule stays attached while the new price is in its first period, with no change ahead', async () => {
    const gateway = await downgraded();

    expect(await gateway.retrieveSubscription('sub_1')).toMatchObject({
      priceId: 'price_2',
      scheduledPriceId: null,
      scheduledChangeAt: null,
    });
    await expect(gateway.setCancelAtPeriodEnd({ ...stop, idempotencyKey: 'a' })).rejects.toThrow(
      'cannot be changed',
    );

    await gateway.releaseScheduledChange('sub_1', 'release');
    await gateway.setCancelAtPeriodEnd({ ...stop, idempotencyKey: 'b' });
    expect(gateway.current('sub_1')).toMatchObject({ priceId: 'price_2', cancelAtPeriodEnd: true });
  });

  it('the schedule lets go by itself at the next renewal', async () => {
    const gateway = await downgraded();
    gateway.renew('sub_1');

    await gateway.setCancelAtPeriodEnd({ ...stop, idempotencyKey: 'a' });

    expect(gateway.current('sub_1').cancelAtPeriodEnd).toBe(true);
  });

  it('a state set by a spec has no schedule of the one before', async () => {
    const gateway = await downgraded();
    gateway.setSubscription(aProviderSubscription({ id: 'sub_1' }));

    await gateway.setCancelAtPeriodEnd({ ...stop, idempotencyKey: 'a' });

    expect(gateway.current('sub_1').cancelAtPeriodEnd).toBe(true);
  });

  it('a key used before does nothing the second time, whatever changed since', async () => {
    const gateway = new FakePaymentGateway();
    gateway.setSubscription(aProviderSubscription({ id: 'sub_1' }));
    const schedule = (idempotencyKey: string) =>
      gateway.scheduleSubscriptionPrice({
        subscriptionId: 'sub_1',
        priceId: 'price_2',
        idempotencyKey,
      });

    await gateway.setCancelAtPeriodEnd({ ...stop, idempotencyKey: 'stop' });
    await gateway.setCancelAtPeriodEnd({ ...stop, cancel: false, idempotencyKey: 'undo' });
    await gateway.setCancelAtPeriodEnd({ ...stop, idempotencyKey: 'stop' });
    expect(gateway.current('sub_1').cancelAtPeriodEnd).toBe(false);

    await schedule('first');
    await gateway.releaseScheduledChange('sub_1', 'release');
    await schedule('second');
    await gateway.releaseScheduledChange('sub_1', 'release');
    expect(gateway.current('sub_1').scheduledPriceId).toBe('price_2');
  });
});
