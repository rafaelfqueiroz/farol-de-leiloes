// SPEC-012 BR-012-31 (AR-10): what releasing a former payer asks of Stripe. The client is a stub that
// records the calls, so nothing reaches Stripe (TS-07).
import { describe, expect, it, vi } from 'vitest';
import { testConfigService } from '../../../test/support/test-env.js';
import { StripePaymentGateway } from './stripe-payment-gateway.js';

const page = (methods: object[]) => ({
  autoPagingToArray: vi.fn().mockResolvedValue(methods),
});

function build() {
  const gateway = new StripePaymentGateway(testConfigService());
  const stripe = {
    customers: {
      retrieve: vi.fn(),
      update: vi.fn().mockResolvedValue({}),
      listPaymentMethods: vi.fn().mockReturnValue(page([])),
    },
    paymentMethods: { detach: vi.fn().mockResolvedValue({}), retrieve: vi.fn() },
    subscriptions: { update: vi.fn().mockResolvedValue({}) },
    invoices: { list: vi.fn().mockReturnValue(page([])) },
    // What an invoice was paid with: a release never needs it.
    invoicePayments: { list: vi.fn().mockRejectedValue(new Error('refused')) },
  };
  Object.assign(gateway, { stripe });
  return { gateway, stripe };
}

/** A customer as our checkout leaves it. */
const CUSTOMER = {
  id: 'cus_1',
  name: 'Ana Titular',
  email: 'ana@example.test',
  metadata: { userId: 'u1' },
  phone: null,
  address: null,
  shipping: null,
  default_source: null,
  invoice_settings: { default_payment_method: null },
};

describe('StripePaymentGateway: the payer of an office (BR-012-31)', () => {
  describe('listOpenInvoices', () => {
    it('reads the unpaid invoices of every page, and no payment', async () => {
      const { gateway, stripe } = build();
      const open = page([
        { id: 'in_2', status: 'open', billing_reason: 'subscription_update' },
        { id: 'in_1', status: 'open', billing_reason: 'subscription_cycle' },
        { id: 'in_0', status: 'open', billing_reason: 'manual' },
      ]);
      stripe.invoices.list.mockReturnValue(open);

      expect(await gateway.listOpenInvoices('sub_1')).toEqual([
        { id: 'in_2', reason: 'subscription_update' },
        { id: 'in_1', reason: 'subscription_cycle' },
        { id: 'in_0', reason: 'other' },
      ]);

      expect(stripe.invoices.list.mock.calls).toEqual([
        [{ subscription: 'sub_1', status: 'open', limit: 100 }],
      ]);
      expect(open.autoPagingToArray).toHaveBeenCalledWith({ limit: 10_000 });
      expect(stripe.invoicePayments.list).not.toHaveBeenCalled();
    });
  });

  describe('retrieveCustomer', () => {
    it('reads every payment method, of every kind and page, with when each was made', async () => {
      const { gateway, stripe } = build();
      stripe.customers.retrieve.mockResolvedValue({
        ...CUSTOMER,
        invoice_settings: { default_payment_method: { id: 'pm_2' } },
      });
      const methods = page([
        { id: 'pm_1', type: 'card', created: 1772366400 },
        { id: 'pm_2', type: 'boleto', created: 1772366460 },
      ]);
      stripe.customers.listPaymentMethods.mockReturnValue(methods);

      expect(await gateway.retrieveCustomer('cus_1')).toEqual({
        accountId: 'u1',
        hasOtherPersonalData: false,
        paymentMethods: [
          { id: 'pm_1', createdAt: new Date('2026-03-01T12:00:00.000Z') },
          { id: 'pm_2', createdAt: new Date('2026-03-01T12:01:00.000Z') },
        ],
        defaultPaymentMethodId: 'pm_2',
        hasLegacySource: false,
      });

      // No `type`: Stripe then lists all of them.
      expect(stripe.customers.listPaymentMethods.mock.calls).toEqual([['cus_1', { limit: 100 }]]);
      expect(methods.autoPagingToArray).toHaveBeenCalledWith({ limit: 10_000 });
    });

    it('a customer with nobody’s account and no default', async () => {
      const { gateway, stripe } = build();
      stripe.customers.retrieve.mockResolvedValue({ ...CUSTOMER, metadata: {} });

      expect(await gateway.retrieveCustomer('cus_1')).toEqual({
        accountId: null,
        hasOtherPersonalData: false,
        paymentMethods: [],
        defaultPaymentMethodId: null,
        hasLegacySource: false,
      });
    });

    it.each([
      ['a phone', { phone: '+55 11 90000-0000' }],
      ['an address', { address: { city: 'Fictícia' } }],
      ['a shipping address', { shipping: { name: 'Ana' } }],
    ])('says that %s is there, and never what it is (SC-15)', async (_case, over) => {
      const { gateway, stripe } = build();
      stripe.customers.retrieve.mockResolvedValue({ ...CUSTOMER, ...over });

      expect(await gateway.retrieveCustomer('cus_1')).toMatchObject({ hasOtherPersonalData: true });
    });

    it('a source of the old kind that is no listed method is told apart', async () => {
      const { gateway, stripe } = build();
      stripe.customers.retrieve.mockResolvedValue({ ...CUSTOMER, default_source: 'card_1' });
      expect(await gateway.retrieveCustomer('cus_1')).toMatchObject({ hasLegacySource: true });

      stripe.customers.listPaymentMethods.mockReturnValue(page([{ id: 'card_1', created: 1 }]));
      expect(await gateway.retrieveCustomer('cus_1')).toMatchObject({ hasLegacySource: false });
    });

    it('a customer deleted at Stripe is none; one that cannot be read is a fault', async () => {
      const { gateway, stripe } = build();
      stripe.customers.retrieve.mockResolvedValue({ id: 'cus_1', deleted: true });
      expect(await gateway.retrieveCustomer('cus_1')).toBeNull();
      expect(stripe.customers.listPaymentMethods).not.toHaveBeenCalled();

      stripe.customers.retrieve.mockRejectedValue(new Error('unreachable'));
      await expect(gateway.retrieveCustomer('cus_1')).rejects.toThrow('unreachable');
    });
  });

  describe('detachPaymentMethod', () => {
    it('detaches it', async () => {
      const { gateway, stripe } = build();

      await gateway.detachPaymentMethod('pm_1');

      expect(stripe.paymentMethods.detach.mock.calls).toEqual([['pm_1']]);
    });

    it('one that is on no customer any more is done; any other failure is not', async () => {
      const { gateway, stripe } = build();
      stripe.paymentMethods.detach.mockRejectedValue(new Error('refused'));

      stripe.paymentMethods.retrieve.mockResolvedValue({ id: 'pm_1', customer: null });
      await expect(gateway.detachPaymentMethod('pm_1')).resolves.toBeUndefined();

      stripe.paymentMethods.retrieve.mockResolvedValue({ id: 'pm_1', customer: 'cus_1' });
      await expect(gateway.detachPaymentMethod('pm_1')).rejects.toThrow('refused');

      stripe.paymentMethods.retrieve.mockRejectedValue(new Error('unreachable'));
      await expect(gateway.detachPaymentMethod('pm_1')).rejects.toThrow('refused');
    });
  });

  describe('updateCustomer', () => {
    const CLEARED = { phone: '', address: '', shipping: '' };

    it('puts an account in place of the former one, in one call, and clears what only the former one had', async () => {
      const { gateway, stripe } = build();

      await gateway.updateCustomer('cus_1', {
        holder: { accountId: 'u2', name: 'Bia Colega', email: 'bia@example.test' },
      });

      expect(stripe.customers.update.mock.calls).toEqual([
        [
          'cus_1',
          {
            name: 'Bia Colega',
            email: 'bia@example.test',
            metadata: { userId: 'u2' },
            ...CLEARED,
          },
        ],
      ]);
    });

    it('leaves nobody on the customer of an office with no owner', async () => {
      const { gateway, stripe } = build();

      await gateway.updateCustomer('cus_1', { holder: null });

      expect(stripe.customers.update.mock.calls).toEqual([
        ['cus_1', { name: '', email: '', metadata: { userId: '' }, ...CLEARED }],
      ]);
    });

    it('sets or clears the default method, and nothing else', async () => {
      const { gateway, stripe } = build();

      await gateway.updateCustomer('cus_1', { defaultPaymentMethodId: 'pm_2' });
      await gateway.updateCustomer('cus_1', { defaultPaymentMethodId: null });

      expect(stripe.customers.update.mock.calls).toEqual([
        ['cus_1', { invoice_settings: { default_payment_method: 'pm_2' } }],
        ['cus_1', { invoice_settings: { default_payment_method: '' } }],
      ]);
    });
  });

  it('clearSubscriptionPaymentMethod: the subscription then follows its customer’s default', async () => {
    const { gateway, stripe } = build();

    await gateway.clearSubscriptionPaymentMethod('sub_1');

    expect(stripe.subscriptions.update.mock.calls).toEqual([
      ['sub_1', { default_payment_method: '', default_source: '' }],
    ]);
  });
});
