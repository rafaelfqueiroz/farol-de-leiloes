import { Decimal } from '../../src/common/money/money.js';
import { aProviderPrice } from '../builders/provider-price.builder.js';
import {
  type ChangePriceInput,
  type CheckoutSession,
  type CreateBillingPortalSessionInput,
  type CreateCustomerInput,
  type CreateFixedDiscountInput,
  type CreateOfficeCheckoutInput,
  type CustomerHolder,
  type FixedDiscount,
  type OpenInvoice,
  PaymentGateway,
  type PaymentEvent,
  type PlanChangePreview,
  type PreviewPlanChangeInput,
  type ProviderCustomer,
  type ProviderInvoice,
  type ProviderPrice,
  type ProviderSubscription,
  type ProviderCheckoutSession,
  type RefundInvoiceInput,
  type RefundResult,
  type SetCancelAtPeriodEndInput,
  type SubscriptionInvoice,
  type UpdateCustomerInput,
} from '../../src/payments/payment-gateway.js';

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** A customer as the provider holds it. */
export interface FakeCustomer {
  holder: CustomerHolder | null;
  /** A phone or an address somebody left on it. */
  otherPersonalData: boolean;
  defaultPaymentMethodId: string | null;
  hasLegacySource: boolean;
  deleted: boolean;
}

/** A payment method; `customerId` is null once it was detached, for good. */
interface FakePaymentMethod {
  readonly id: string;
  readonly createdAt: Date;
  customerId: string | null;
}

/** Money taken by a renewal or by a checkout. */
export interface FakeCharge {
  readonly subscriptionId: string;
  readonly paymentMethodId: string;
}

/**
 * TS-03 / TS-07: a hand-written fake of the PaymentGateway port. It records what services asked
 * for, in the port's own vocabulary (reais as Decimal, never centavos: that conversion is the
 * Stripe adapter's, AR-20), and answers predictable ids. Nothing reaches Stripe.
 *
 *   const gateway = new FakePaymentGateway();
 *   gateway.nextWebhookEvent = { id: 'evt_1', type: 'subscription.changed', subscriptionId: 'sub_1' };
 *   gateway.setSubscription(aProviderSubscription({ id: 'sub_1', status: 'active' }));
 *
 * It is never kinder than the provider where money depends on it (BR-012-31): a detached method cannot
 * be used or attached again, the defaults that pointed to it stay, a renewal (`renew`) charges the
 * first default it finds and nothing else, an invoice that was not paid stays open and is tried again
 * with whatever the default is by then (`retryOpenInvoices`), and a repeated idempotency key answers what
 * it answered the first time and does nothing.
 */
export class FakePaymentGateway extends PaymentGateway {
  readonly customers: CreateCustomerInput[] = [];
  readonly cancelledSubscriptions: string[] = [];
  readonly discounts: CreateFixedDiscountInput[] = [];
  readonly deactivatedPromotionCodes: string[] = [];
  /** Every retrieveSubscription call, in order (BR-012-13: a sync always re-reads the provider). */
  readonly retrievals: string[] = [];

  /**
   * What parseWebhookEvent answers; an Error makes it throw (`new WebhookSignatureError()` is a
   * bad signature, any other Error a fault of the mapping).
   */
  nextWebhookEvent: PaymentEvent | Error = {
    id: 'evt_test',
    type: 'unhandled',
    providerType: 'test.event',
  };
  /** Makes deactivatePromotionCode fail, as an unreachable provider would. */
  failDeactivation = false;
  /**
   * Runs at the start of every retrieveSubscription, before it answers: a spec uses it to change
   * the provider's state while a sync is in flight, to hold a retrieve open (concurrency), or to
   * make it fail.
   */
  onRetrieve: ((subscriptionId: string) => Promise<void> | void) | undefined;
  /**
   * Runs after the snapshot was taken and before it is returned: a spec uses it to hold a read
   * whose answer is already STALE (the provider changes while the reader waits), which is what a
   * slow network does to a retrieve.
   */
  afterRetrieve: ((subscriptionId: string) => Promise<void> | void) | undefined;

  /** SPEC-012 billing: every checkout asked for, in order (BR-012-10). */
  readonly checkouts: CreateOfficeCheckoutInput[] = [];
  /** The sessions closed by `expireCheckoutSession`. */
  readonly expiredSessions: string[] = [];
  /** Sessions the buyer already paid: they cannot be expired (`expireCheckoutSession`). */
  readonly completedSessions = new Set<string>();
  /** Every immediate price change asked for (BR-012-16), in order. */
  readonly priceChanges: ChangePriceInput[] = [];
  /** Every scheduled price change asked for (BR-012-17), in order. */
  readonly scheduledChanges: ChangePriceInput[] = [];
  /** The subscriptions whose scheduled change was released, in order. */
  readonly releasedSchedules: string[] = [];
  readonly cancelAtPeriodEndChanges: SetCancelAtPeriodEndInput[] = [];
  /** Refunds actually made (a repeated idempotency key is made once), per invoice, BR-012-29. */
  readonly refunds: Array<RefundInvoiceInput & { refunded: Decimal }> = [];
  /** Every refund REQUEST, repeats included: proves the call happened, not the money moved. */
  readonly refundRequests: string[] = [];
  /** The invoices voided by `voidInvoice`. */
  readonly voidedInvoices: string[] = [];
  /** The sessions asked about by `retrieveCheckoutSession`, and what the provider says of them. */
  readonly checkoutSessions = new Map<string, ProviderCheckoutSession>();
  /** The customers `findCustomerByUserId` knows, by our user id. */
  readonly customersByUser = new Map<string, string>();
  readonly portalSessions: CreateBillingPortalSessionInput[] = [];
  /**
   * What the first (create) invoice of a subscription charged, in reais, when the spec set no
   * invoices of its own: a shortcut for the common case (BR-012-29). Default R$ 199,90.
   */
  readonly paidAmounts = new Map<string, Decimal>();
  /** The invoices of a subscription, newest first; absent means one paid create invoice. */
  readonly subscriptionInvoices = new Map<string, Mutable<SubscriptionInvoice>[]>();
  /** The invoices `listInvoices` answers (BR-012-11), newest first. */
  invoices: ProviderInvoice[] = [];
  /** Invoices of one customer; a customer without an entry gets `invoices`. */
  readonly invoicesByCustomer = new Map<string, ProviderInvoice[]>();
  /** What `previewPlanChange` answers; a spec sets it (default: R$ 100 due now, no credit lines). */
  preview: Omit<PlanChangePreview, 'prorationDate'> = {
    amountDue: new Decimal('100'),
    currency: 'brl',
    lines: [{ amount: new Decimal('100') }],
    nextChargeAt: null,
  };
  /** Every preview asked for: proves nothing else was called (read only, BR-012-16). */
  readonly previewRequests: PreviewPlanChangeInput[] = [];
  /** Answers a preview from the request itself (a spec moves the figure with the date or the state). */
  onPreview:
    ((input: PreviewPlanChangeInput) => Omit<PlanChangePreview, 'prorationDate'>) | undefined;
  /** Makes previewPlanChange fail, as an unreachable provider would. */
  failPreview = false;
  /** The provider's prices by id (BR-012-02); an absent one does not exist. */
  readonly prices = new Map<string, ProviderPrice>();
  /**
   * The provider has a price exactly like this plan's (BR-012-02): what the catalog script finds
   * when it checks a definition. `overrides` makes it diverge.
   */
  listsPlan(
    plan: { stripePriceId: string; price: Decimal; interval: 'month' | 'year' },
    overrides: Partial<ProviderPrice> = {},
  ): void {
    this.prices.set(
      plan.stripePriceId,
      aProviderPrice({
        id: plan.stripePriceId,
        amount: plan.price,
        interval: plan.interval,
        ...overrides,
      }),
    );
  }

  /** Makes refundInvoice fail for these invoices, as an unreachable provider would. */
  readonly failRefundFor = new Set<string>();
  /** Makes refundInvoice answer zero without moving money (the bug F1 must not accept). */
  refundAnswersZero = false;
  /** The order of the plan-change calls (price, schedule, release), BR-012-16/17. */
  readonly callLog: string[] = [];
  /** How many times the invoice list was read from the provider (the cache, F9). */
  invoiceReads = 0;
  /** Makes the plan-change calls (price, schedule, release) fail, as a rejecting provider would. */
  failChanges = false;
  /** Makes getPrice fail. */
  failPriceLookup = false;
  /** Makes retrieveCheckoutSession fail. */
  failSessionLookup = false;
  /** Makes the next createOfficeCheckout / createBillingPortalSession / listInvoices fail. */
  failCheckout = false;
  failPortal = false;
  failInvoices = false;
  /** An upgrade is applied at once (a paid proration) instead of pending until `payPendingChange`. */
  payUpgradesAtOnce = false;
  /**
   * An upgrade is paid like a renewal: at once when the default method is there (it is charged, and the
   * new price applies), else it stays pending.
   */
  chargesUpgrades = false;
  /** Runs at the start of every refund request, before it is recorded (concurrency specs). */
  onRefund: ((invoiceId: string) => Promise<void> | void) | undefined;

  /**
   * Runs before and after every call that changes something or that a release reads (BR-012-31): a
   * spec makes the call fail (throw), or stops the process in the middle of it (never settle).
   */
  onCall: ((moment: 'before' | 'after', call: string) => Promise<void> | void) | undefined;
  /** Every renewal and paid checkout that took money, in order. */
  readonly charges: FakeCharge[] = [];
  /** The provider clears a default whose method is detached. Its documentation does not say. */
  clearsDefaultsOnDetach = false;

  private readonly people = new Map<string, FakeCustomer>();
  private readonly methods = new Map<string, FakePaymentMethod>();
  private readonly answers = new Map<string, unknown>();
  private readonly pendingPriceChanges = new Map<string, { priceId: string; invoiceId: string }>();
  /** Subscriptions in the last phase of a schedule: its change took effect, and it is still attached. */
  private readonly inLastPhase = new Set<string>();
  private invoiceNumber = 0;
  private readonly refundKeys = new Map<string, Decimal>();
  private readonly subscriptions = new Map<string, ProviderSubscription>();

  /** The provider's current state of a subscription; replaces what was there. */
  setSubscription(subscription: ProviderSubscription): void {
    this.subscriptions.set(subscription.id, subscription);
    this.inLastPhase.delete(subscription.id);
    if (!this.people.has(subscription.customerId)) this.addCustomer(subscription.customerId);
  }

  // ---- Who pays (BR-012-31) -------------------------------------------------------------------

  /** A customer the provider has; every subscription has one, empty unless a spec says more. */
  addCustomer(id: string, over: Partial<FakeCustomer> = {}): void {
    this.people.set(id, {
      holder: null,
      otherPersonalData: false,
      defaultPaymentMethodId: null,
      hasLegacySource: false,
      deleted: false,
      ...over,
    });
  }

  hasCustomer(id: string): boolean {
    return this.people.has(id);
  }

  /** The customer as it is now. */
  customer(id: string): FakeCustomer {
    const customer = this.people.get(id);
    if (!customer) throw new Error('resource_missing');
    return customer;
  }

  /** Somebody saves a method on the provider's page. It becomes a default only if they say so. */
  addPaymentMethod(
    customerId: string,
    method: { id: string; createdAt: Date; asDefault?: boolean },
  ): void {
    if (this.methods.has(method.id)) throw new Error('a method is attached once');
    // Like the provider: whole seconds.
    const createdAt = new Date(Math.floor(method.createdAt.getTime() / 1000) * 1000);
    this.methods.set(method.id, { id: method.id, createdAt, customerId });
    if (method.asDefault) this.customer(customerId).defaultPaymentMethodId = method.id;
  }

  /** The methods on the customer now, in the order they were added. */
  paymentMethodsOf(customerId: string): string[] {
    return this.attached(customerId).map(({ id }) => id);
  }

  private attached(customerId: string): FakePaymentMethod[] {
    return [...this.methods.values()].filter((method) => method.customerId === customerId);
  }

  /**
   * The paid period ends. Like the provider, the invoice tries the subscription's default, else the
   * customer's, and never another method: with none, or with one that was detached, nobody is charged.
   * A scheduled price applies now, and its schedule lets go only when that phase ends: the next renewal.
   */
  renew(subscriptionId: string): 'charged' | 'failed' | 'ended' {
    const { status, cancelAtPeriodEnd, scheduledPriceId, priceId, currentPeriodEnd } =
      this.current(subscriptionId);
    if (status === 'canceled') return 'ended';
    if (cancelAtPeriodEnd) {
      this.apply(subscriptionId, { status: 'canceled', endedAt: currentPeriodEnd });
      return 'ended';
    }
    const charged = this.charge(subscriptionId);
    if (!charged) this.leaveOpen(subscriptionId, 'subscription_cycle');
    this.apply(subscriptionId, {
      priceId: scheduledPriceId ?? priceId,
      scheduledPriceId: null,
      scheduledChangeAt: null,
      currentPeriodStart: currentPeriodEnd,
      currentPeriodEnd: new Date((currentPeriodEnd?.getTime() ?? 0) + 30 * 24 * 60 * 60 * 1000),
      status: charged ? 'active' : 'past_due',
    });
    if (scheduledPriceId === null) this.inLastPhase.delete(subscriptionId);
    else this.inLastPhase.add(subscriptionId);
    return charged ? 'charged' : 'failed';
  }

  private leaveOpen(subscriptionId: string, reason: SubscriptionInvoice['reason']): string {
    const id = `in_open_${(this.invoiceNumber += 1)}`;
    const nothing = new Decimal(0);
    this.invoicesOf(subscriptionId).unshift({
      id,
      reason,
      status: 'open',
      amountPaid: nothing,
      amountRefunded: nothing,
    });
    return id;
  }

  /**
   * The provider tries the unpaid invoices of a subscription again, with the default of this moment: a
   * card that was added since pays them too. An upgrade that waited for its invoice then applies.
   */
  retryOpenInvoices(subscriptionId: string): void {
    for (const invoice of this.invoicesOf(subscriptionId)) {
      if (invoice.status !== 'open' || !this.charge(subscriptionId)) continue;
      invoice.status = 'paid';
      if (this.pendingPriceChanges.get(subscriptionId)?.invoiceId === invoice.id) {
        this.payPendingChange(subscriptionId);
      }
      if (invoice.reason === 'subscription_cycle') this.apply(subscriptionId, { status: 'active' });
    }
  }

  /** Charges the first default it finds, the subscription's, else the customer's, else a legacy source. */
  private charge(subscriptionId: string): boolean {
    const { customerId, defaultPaymentMethodId: own } = this.current(subscriptionId);
    const { defaultPaymentMethodId, hasLegacySource } = this.customer(customerId);
    const legacy = hasLegacySource ? 'legacy_source' : null;
    const paymentMethodId = own ?? defaultPaymentMethodId ?? legacy;
    if (paymentMethodId === null) return false;
    const usable =
      paymentMethodId === legacy ||
      this.attached(customerId).some(({ id }) => id === paymentMethodId);
    if (usable) this.charges.push({ subscriptionId, paymentMethodId });
    return usable;
  }

  /**
   * The buyer pays an open checkout with a method they type now: it is saved on the customer, is the
   * subscription's own default, and is charged.
   */
  payCheckout(sessionId: string, method: { id: string; createdAt: Date }): string {
    if (this.checkoutSessions.get(sessionId)?.state !== 'open') throw new Error('session not open');
    const checkout = this.checkouts[Number(sessionId.replace('cs_fake_', '')) - 1];
    if (!checkout) throw new Error('no checkout');
    const subscriptionId = `sub_of_${sessionId}`;
    this.addPaymentMethod(checkout.customerId, method);
    this.setSubscription({
      id: subscriptionId,
      status: 'active',
      customerId: checkout.customerId,
      cancelAtPeriodEnd: false,
      currentPeriodStart: method.createdAt,
      currentPeriodEnd: new Date(method.createdAt.getTime() + 30 * 24 * 60 * 60 * 1000),
      priceId: checkout.priceId,
      scheduledPriceId: null,
      scheduledChangeAt: null,
      firstInvoicePaidAt: method.createdAt,
      firstInvoiceFree: false,
      subscriptionRef: checkout.subscriptionRef,
      canceledAt: null,
      endedAt: null,
      defaultPaymentMethodId: method.id,
    });
    this.checkoutSessions.set(sessionId, { state: 'complete', subscriptionId });
    this.completedSessions.add(sessionId);
    this.charges.push({ subscriptionId, paymentMethodId: method.id });
    return subscriptionId;
  }

  /** One call that a spec can stop or make fail. A key used before answers its first result. */
  private async call<T>(name: string, key: string | undefined, act: () => T): Promise<T> {
    await this.onCall?.('before', name);
    let answer: T;
    if (key !== undefined && this.answers.has(key)) answer = this.answers.get(key) as T;
    else {
      answer = act();
      if (key !== undefined) this.answers.set(key, answer);
    }
    await this.onCall?.('after', name);
    return answer;
  }

  async retrieveCustomer(customerId: string): Promise<ProviderCustomer | null> {
    return this.call('retrieveCustomer', undefined, () => {
      const customer = this.customer(customerId);
      if (customer.deleted) return null;
      return {
        accountId: customer.holder?.accountId ?? null,
        hasOtherPersonalData: customer.otherPersonalData,
        paymentMethods: this.attached(customerId).map(({ id, createdAt }) => ({ id, createdAt })),
        defaultPaymentMethodId: customer.defaultPaymentMethodId,
        hasLegacySource: customer.hasLegacySource,
      };
    });
  }

  async detachPaymentMethod(paymentMethodId: string): Promise<void> {
    await this.call('detachPaymentMethod', undefined, () => {
      const method = this.methods.get(paymentMethodId);
      if (!method) throw new Error('resource_missing');
      method.customerId = null;
      if (!this.clearsDefaultsOnDetach) return;
      for (const customer of this.people.values()) {
        if (customer.defaultPaymentMethodId === paymentMethodId) {
          customer.defaultPaymentMethodId = null;
        }
      }
      for (const [id, { defaultPaymentMethodId }] of this.subscriptions) {
        if (defaultPaymentMethodId === paymentMethodId) {
          this.apply(id, { defaultPaymentMethodId: null });
        }
      }
    });
  }

  async updateCustomer(customerId: string, input: UpdateCustomerInput): Promise<void> {
    await this.call(
      'holder' in input ? 'updateCustomer:holder' : 'updateCustomer:default',
      undefined,
      () => {
        const customer = this.customer(customerId);
        if ('holder' in input) {
          Object.assign(customer, { holder: input.holder, otherPersonalData: false });
          return;
        }
        const { defaultPaymentMethodId } = input;
        if (
          defaultPaymentMethodId !== null &&
          !this.paymentMethodsOf(customerId).includes(defaultPaymentMethodId)
        ) {
          throw new Error('the method is not on the customer');
        }
        customer.defaultPaymentMethodId = defaultPaymentMethodId;
      },
    );
  }

  async clearSubscriptionPaymentMethod(subscriptionId: string): Promise<void> {
    await this.call('clearSubscriptionPaymentMethod', undefined, () =>
      this.apply(subscriptionId, { defaultPaymentMethodId: null }),
    );
  }

  async createCustomer(input: CreateCustomerInput): Promise<{ id: string }> {
    this.customers.push(input);
    const { userId: accountId, name, email, idempotencyKey } = input;
    return this.call('createCustomer', idempotencyKey, () => {
      const id = `cus_fake_${this.customers.length}`;
      this.addCustomer(id, { holder: { accountId, name, email } });
      return { id };
    });
  }

  async createOfficeCheckout(input: CreateOfficeCheckoutInput): Promise<CheckoutSession> {
    if (this.failCheckout) throw new Error('provider unreachable');
    return this.call('createOfficeCheckout', input.idempotencyKey, () => {
      this.checkouts.push(input);
      const sessionId = `cs_fake_${this.checkouts.length}`;
      this.checkoutSessions.set(sessionId, { state: 'open', subscriptionId: null });
      return { sessionId, url: `https://checkout.example.test/${sessionId}` };
    });
  }

  async expireCheckoutSession(sessionId: string): Promise<'expired' | 'completed'> {
    return this.call('expireCheckoutSession', undefined, () => {
      if (this.completedSessions.has(sessionId)) return 'completed';
      this.expiredSessions.push(sessionId);
      this.checkoutSessions.set(sessionId, { state: 'expired', subscriptionId: null });
      return 'expired';
    });
  }

  /** The provider's subscription as it is now (a spec reads what the port changed). */
  current(subscriptionId: string): ProviderSubscription {
    const current = this.subscriptions.get(subscriptionId);
    if (!current) throw new Error('resource_missing');
    return current;
  }

  async changeSubscriptionPrice(input: ChangePriceInput): Promise<void> {
    if (this.failChanges) throw new Error('the provider rejected the change');
    this.callLog.push('price');
    this.priceChanges.push(input);
    await this.call('changeSubscriptionPrice', input.idempotencyKey, () => {
      // BR-012-16: pending until the prorated invoice is paid, unless the spec pays at once.
      const paid = this.chargesUpgrades && this.charge(input.subscriptionId);
      if (this.payUpgradesAtOnce || paid)
        this.apply(input.subscriptionId, { priceId: input.priceId });
      else {
        const invoiceId = this.leaveOpen(input.subscriptionId, 'subscription_update');
        this.pendingPriceChanges.set(input.subscriptionId, { priceId: input.priceId, invoiceId });
      }
    });
  }

  /** The prorated invoice of a pending upgrade was paid: the provider bills the new price. */
  payPendingChange(subscriptionId: string): void {
    const pending = this.pendingPriceChanges.get(subscriptionId);
    if (pending === undefined) throw new Error('no pending change');
    const { priceId, invoiceId } = pending;
    this.pendingPriceChanges.delete(subscriptionId);
    this.findInvoice(invoiceId).status = 'paid';
    this.apply(subscriptionId, { priceId });
  }

  async previewPlanChange(input: PreviewPlanChangeInput): Promise<PlanChangePreview> {
    if (this.failPreview) throw new Error('provider unreachable');
    this.previewRequests.push(input);
    const answer = await this.call(
      'previewPlanChange',
      undefined,
      () => this.onPreview?.(input) ?? this.preview,
    );
    // like the provider: the figure is as of the date it was asked for
    return { ...answer, prorationDate: input.prorationDate };
  }

  async scheduleSubscriptionPrice(input: ChangePriceInput): Promise<void> {
    if (this.failChanges) throw new Error('the provider rejected the change');
    this.callLog.push('schedule');
    this.scheduledChanges.push(input);
    await this.call('scheduleSubscriptionPrice', input.idempotencyKey, () =>
      this.apply(input.subscriptionId, {
        scheduledPriceId: input.priceId,
        scheduledChangeAt: this.current(input.subscriptionId).currentPeriodEnd,
      }),
    );
  }

  async releaseScheduledChange(subscriptionId: string, idempotencyKey?: string): Promise<void> {
    if (this.failChanges) throw new Error('the provider rejected the change');
    this.callLog.push('release');
    this.releasedSchedules.push(subscriptionId);
    await this.call('releaseScheduledChange', idempotencyKey, () => {
      this.inLastPhase.delete(subscriptionId);
      this.apply(subscriptionId, { scheduledPriceId: null, scheduledChangeAt: null });
    });
  }

  async setCancelAtPeriodEnd(input: SetCancelAtPeriodEndInput): Promise<void> {
    this.cancelAtPeriodEndChanges.push(input);
    await this.call(`setCancelAtPeriodEnd:${input.cancel}`, input.idempotencyKey, () => {
      // An ended subscription refuses it, and so does one that a schedule manages, also in its last
      // phase. The second is the worse of two readings of the provider's documentation, which only says
      // that a schedule may overwrite a direct change: not confirmed.
      const { status, scheduledPriceId } = this.current(input.subscriptionId);
      const scheduled = scheduledPriceId !== null || this.inLastPhase.has(input.subscriptionId);
      if (status === 'canceled' || scheduled) throw new Error('cannot be changed');
      this.apply(input.subscriptionId, { cancelAtPeriodEnd: input.cancel });
    });
  }

  /** The invoices of a subscription; the default is one paid create invoice (see `paidAmounts`). */
  private invoicesOf(subscriptionId: string): Mutable<SubscriptionInvoice>[] {
    let own = this.subscriptionInvoices.get(subscriptionId);
    if (!own) {
      own = [
        {
          id: `in_create_${subscriptionId}`,
          reason: 'subscription_create',
          status: 'paid',
          amountPaid: this.paidAmounts.get(subscriptionId) ?? new Decimal('199.90'),
          amountRefunded: new Decimal(0),
        },
      ];
      this.subscriptionInvoices.set(subscriptionId, own);
    }
    return own;
  }

  async listSubscriptionInvoices(subscriptionId: string): Promise<SubscriptionInvoice[]> {
    return this.call('listSubscriptionInvoices', undefined, () =>
      this.invoicesOf(subscriptionId).map((invoice) => ({ ...invoice })),
    );
  }

  async listOpenInvoices(subscriptionId: string): Promise<OpenInvoice[]> {
    return this.call('listOpenInvoices', undefined, () =>
      this.invoicesOf(subscriptionId)
        .filter(({ status }) => status === 'open')
        .map(({ id, reason }) => ({ id, reason })),
    );
  }

  async refundInvoice(input: RefundInvoiceInput): Promise<RefundResult> {
    await this.onRefund?.(input.invoiceId);
    this.refundRequests.push(input.idempotencyKey);
    if (this.failRefundFor.has(input.invoiceId)) throw new Error('provider unreachable');
    // The provider deduplicates by key: a repeat answers the first refund, moving no money again.
    const earlier = this.refunds.find((refund) => refund.idempotencyKey === input.idempotencyKey);
    if (earlier) return { refunded: earlier.refunded };
    if (this.refundAnswersZero) return { refunded: new Decimal(0) };
    const invoice = this.findInvoice(input.invoiceId);
    const remaining = invoice.amountPaid.minus(invoice.amountRefunded);
    invoice.amountRefunded = invoice.amountPaid;
    if (remaining.greaterThan(0)) this.refunds.push({ ...input, refunded: remaining });
    return { refunded: remaining };
  }

  private findInvoice(invoiceId: string): Mutable<SubscriptionInvoice> {
    if (invoiceId.startsWith('in_create_')) this.invoicesOf(invoiceId.replace('in_create_', ''));
    for (const own of this.subscriptionInvoices.values()) {
      const invoice = own.find((candidate) => candidate.id === invoiceId);
      if (invoice) return invoice;
    }
    throw new Error('resource_missing');
  }

  async voidInvoice(invoiceId: string): Promise<void> {
    await this.call('voidInvoice', undefined, () => {
      const invoice = this.findInvoice(invoiceId);
      if (invoice.status === 'paid') throw new Error('a paid invoice cannot be voided');
      invoice.status = 'void';
      this.voidedInvoices.push(invoiceId);
      for (const [id, pending] of this.pendingPriceChanges) {
        if (pending.invoiceId === invoiceId) this.pendingPriceChanges.delete(id);
      }
    });
  }

  async retrieveCheckoutSession(sessionId: string): Promise<ProviderCheckoutSession> {
    if (this.failSessionLookup) throw new Error('provider unreachable');
    return this.call('retrieveCheckoutSession', undefined, () => {
      const known = this.checkoutSessions.get(sessionId);
      if (known) return known;
      throw new Error('resource_missing');
    });
  }

  async findCustomerByUserId(userId: string): Promise<string | null> {
    return this.customersByUser.get(userId) ?? null;
  }

  async listInvoices(customerId: string): Promise<ProviderInvoice[]> {
    this.invoiceReads += 1;
    if (this.failInvoices) throw new Error('provider unreachable');
    return this.invoicesByCustomer.get(customerId) ?? this.invoices;
  }

  async createBillingPortalSession(
    input: CreateBillingPortalSessionInput,
  ): Promise<{ url: string }> {
    if (this.failPortal) throw new Error('provider unreachable');
    return this.call('createBillingPortalSession', undefined, () => {
      this.portalSessions.push(input);
      return { url: `https://billing.example.test/session_${this.portalSessions.length}` };
    });
  }

  async getPrice(priceId: string): Promise<ProviderPrice | null> {
    if (this.failPriceLookup) throw new Error('provider unreachable');
    return this.prices.get(priceId) ?? null;
  }

  private apply(subscriptionId: string, changes: Partial<ProviderSubscription>): void {
    this.subscriptions.set(subscriptionId, { ...this.current(subscriptionId), ...changes });
  }

  async cancelSubscription(subscriptionId: string): Promise<void> {
    this.cancelledSubscriptions.push(subscriptionId);
    const current = this.subscriptions.get(subscriptionId);
    if (current) {
      this.subscriptions.set(subscriptionId, { ...current, status: 'canceled' });
    }
  }

  async retrieveSubscription(subscriptionId: string): Promise<ProviderSubscription> {
    this.retrievals.push(subscriptionId);
    await this.onRetrieve?.(subscriptionId);
    const current = await this.call('retrieveSubscription', undefined, () =>
      this.subscriptions.get(subscriptionId),
    );
    if (!current) throw new Error('resource_missing');
    await this.afterRetrieve?.(subscriptionId);
    return current;
  }

  async createFixedDiscount(input: CreateFixedDiscountInput): Promise<FixedDiscount> {
    this.discounts.push(input);
    const n = this.discounts.length;
    return { couponId: `coupon_fake_${n}`, promotionCodeId: `promo_fake_${n}` };
  }

  async deactivatePromotionCode(promotionCodeId: string): Promise<void> {
    if (this.failDeactivation) throw new Error('provider unreachable');
    this.deactivatedPromotionCodes.push(promotionCodeId);
  }

  parseWebhookEvent(): PaymentEvent {
    if (this.nextWebhookEvent instanceof Error) throw this.nextWebhookEvent;
    return this.nextWebhookEvent;
  }

  /** The amounts asked for, in reais, as strings — handy for assertions. */
  discountAmounts(): string[] {
    return this.discounts.map((discount) => discount.amountOff.toFixed());
  }
}
