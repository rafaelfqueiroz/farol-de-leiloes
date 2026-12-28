// SPEC-011 BR-011-43, SPEC-009 BR-009-22, SPEC-012 BR-012-31 (TS-02): the operator's command that passes
// the ownership of an office, on a real MongoDB. The API and the script are two processes, each with its
// own connection; the API has what production binds once offices open. Only the clock, the mailer and the
// payment provider are fakes (TS-07). The same moment as something else: pass-ownership-races.spec.ts.
// The words it says: src/offices/pass-ownership/pass-ownership.spec.ts. Names are invented (TS-27).
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getConnectionToken } from '@nestjs/mongoose';
import { type Connection, type mongo, Types } from 'mongoose';
import { OfficeMembershipsStore } from '../../src/access/relationships/office-memberships.store.js';
import { AdminAccountsModule } from '../../src/admin-accounts/admin-accounts.module.js';
import { Decimal } from '../../src/common/money/money.js';
import { OfficesCoreModule } from '../../src/offices/offices-core.module.js';
import { StoredOfficeMembersSource } from '../../src/offices/stored-office-members.source.js';
import { PaymentGateway } from '../../src/payments/payment-gateway.js';
import { PlansService } from '../../src/plans/plans.service.js';
import { PrivacyRightsModule } from '../../src/privacy/rights/privacy-rights.module.js';
import { OFFICE_MEMBERS_SOURCE } from '../../src/subscriptions/ports/office-members.source.js';
import { SubscriptionsBillingModule } from '../../src/subscriptions/subscriptions-billing.module.js';
import { SubscriptionsReconcileJob } from '../../src/subscriptions/subscriptions-reconcile.job.js';
import { SubscriptionsRepository } from '../../src/subscriptions/subscriptions.repository.js';
import { SubscriptionsService } from '../../src/subscriptions/subscriptions.service.js';
import { UsersService } from '../../src/users/users.service.js';
import { aProviderSubscription } from '../builders/provider-subscription.builder.js';
import { DAY } from '../fakes/fake-clock.js';
import { FakePaymentGateway } from '../fakes/fake-payment-gateway.js';
import { answerOf, type TestAccount } from '../isolation/support/isolation-app.js';
import { expectNoneLogged, spyOnLogger } from '../support/logger-spy.js';
import { createOfficesApp, type OfficesApp } from '../support/offices-app.js';
import {
  createPassOwnershipApp,
  type PassOwnershipApp,
  wholeDatabase,
} from '../support/pass-ownership-app.js';
import { nextOrigin } from '../support/privacy-rights-app.js';
import { useTestDatabase } from '../support/test-database.js';

const oid = (id: string) => new Types.ObjectId(id);
const NO_CODE = '0000000000';

/** The gateway, with the name of every method that is called on it. */
function recorded(gateway: FakePaymentGateway, calls: string[]): FakePaymentGateway {
  return new Proxy(gateway, {
    get(target, name) {
      const member: unknown = Reflect.get(target, name);
      if (typeof member !== 'function') return member;
      return (...args: unknown[]): unknown => {
        calls.push(String(name));
        return Reflect.apply(member, target, args);
      };
    },
  });
}

describe('BR-011-43: npm run offices:pass-ownership', () => {
  const db = useTestDatabase();
  const empty = useTestDatabase();
  const gateway = new FakePaymentGateway();
  /** What the script asked of the provider. */
  const asked: string[] = [];
  let app: OfficesApp;
  let script: PassOwnershipApp;
  let connection: Connection;
  let subscriptions: SubscriptionsRepository;
  let sync: SubscriptionsService;
  let plans: PlansService;
  let admin: TestAccount;
  let counter = 0;
  /** A new office for each test: Ana owns it; Bia and Caio are members. */
  let ana: TestAccount;
  let bia: TestAccount;
  let caio: TestAccount;
  let officeId: string;
  let ids: Record<'ana' | 'bia' | 'caio', string>;

  const now = () => app.harness.clock.now();
  const account = (name: string) => app.signUp(`p${(counter += 1)}`, name);
  const run = (who: TestAccount, code?: string, named?: string) =>
    script.run({
      email: who.email,
      ...(code === undefined ? {} : { code }),
      ...(named === undefined ? {} : { officeId: named }),
    });
  /** What a person does: reads the dry run and takes its code. */
  const codeFor = async (who: TestAccount): Promise<string> => {
    const { code, text } = await run(who);
    expect(code).toBe(0);
    return /--confirm ([0-9a-f]{10})/.exec(text)?.[1] ?? '';
  };
  const pass = async (who: TestAccount) => run(who, await codeFor(who));
  const setStatus = (who: TestAccount, status: string) =>
    connection.collection('users').updateOne({ _id: oid(who.id) }, { $set: { status } });
  const officeRow = (id = officeId) => connection.collection('offices').findOne({ _id: oid(id) });
  const subscriptionRow = () =>
    connection.collection('subscriptions').findOne({ officeId: oid(officeId) });
  const roles = async () =>
    (
      await app.offices.memberships
        .find({ ownerId: oid(officeId), status: 'active' })
        .sort({ _id: 1 })
        .toArray()
    ).map((row) => [row['_id'].toHexString(), row['role']]);
  const ask = (owner: TestAccount, memberId: string) =>
    answerOf(app.as(owner).post('/api/office/owner-request').send({ memberId }));
  const accept = (who: TestAccount) =>
    answerOf(app.as(who).post('/api/office/owner-request/accept').send({}));

  /** The office's plan, paid by Ana with her card since `paidAgo`. Answers the provider's ids. */
  async function subscribe(
    office = officeId,
    owner = ana,
    paidAgo = 10 * DAY,
  ): Promise<{ providerId: string; customerId: string }> {
    const plan = await plans.findByCode('escritorio-5');
    if (!plan) throw new Error('no plan');
    const pending = await subscriptions.createPending({
      buyerUserId: owner.id,
      planId: plan.id,
      planCode: plan.code,
      activeJourneyLimit: plan.activeJourneyLimit,
      officeId: office,
    });
    const [providerId, customerId] = [`sub_${pending.id}`, `cus_${pending.id}`];
    const start = new Date(now().getTime() - paidAgo);
    gateway.addCustomer(customerId, {
      holder: { accountId: owner.id, name: 'Ana Titular', email: owner.email },
    });
    gateway.addPaymentMethod(customerId, { id: `pm_${pending.id}`, createdAt: start });
    gateway.setSubscription(
      aProviderSubscription({
        id: providerId,
        customerId,
        defaultPaymentMethodId: `pm_${pending.id}`,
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
    return { providerId, customerId };
  }

  beforeAll(async () => {
    app = await createOfficesApp(
      db,
      { R2_PRIVATE_BUCKET: 'test-private-bucket' },
      [SubscriptionsBillingModule, OfficesCoreModule, PrivacyRightsModule, AdminAccountsModule],
      (builder) =>
        builder
          .overrideProvider(PaymentGateway)
          .useValue(gateway)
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
    const plan = {
      code: 'escritorio-5',
      name: 'Escritório 5',
      price: new Decimal('199.90'),
      interval: 'month' as const,
      activeJourneyLimit: 5,
      stripePriceId: 'price_5',
      status: 'OFFERED' as const,
      sortOrder: 5,
    };
    gateway.listsPlan(plan);
    await plans.upsertCatalog([plan]);
    admin = await account('Rui Operador');
    await app.makeAdmin(admin);

    script = await createPassOwnershipApp(
      db,
      { clock: app.harness.clock, gateway: recorded(gateway, asked) },
      (builder) =>
        builder.overrideProvider(OFFICE_MEMBERS_SOURCE).useValue({
          memberContacts: () => Promise.reject(new Error('no e-mail goes out')),
          presentOwner: (id: string) =>
            script.moduleRef.get(StoredOfficeMembersSource, { strict: false }).presentOwner(id),
        }),
    );
  });

  afterAll(async () => {
    await script.close();
    await app.close();
  });

  beforeEach(async () => {
    [ana, bia, caio] = [
      await account('Ana Titular'),
      await account('Bia Colega'),
      await account('Caio Outro'),
    ];
    officeId = await app.offices.create('Azul Assessoria', ana);
    ids = {
      ana: (await app.offices.store.activeMembershipOf(ana.id))?.id ?? '',
      bia: (await app.offices.join(officeId, bia)).id,
      caio: (await app.offices.join(officeId, caio)).id,
    };
    asked.length = 0;
  });

  afterEach(() => {
    gateway.onCall = undefined;
    vi.restoreAllMocks();
  });

  const biaOwns = () => [
    [ids.ana, 'member'],
    [ids.bia, 'owner'],
    [ids.caio, 'member'],
  ];

  /** Runs it and proves that the whole database, indexes included, is as it was. */
  async function writesNothing<T>(act: () => Promise<T>): Promise<T> {
    const before = await wholeDatabase(connection);
    const answer = await act();
    expect(await wholeDatabase(connection)).toEqual(before);
    return answer;
  }

  describe('the dry run', () => {
    it('shows the office, who has it, who takes over, the open request and the plan, with a code, and writes nothing', async () => {
      await subscribe();
      await ask(ana, ids.caio);

      const { code, text } = await writesNothing(() => run(bia));

      expect(code).toBe(0);
      expect(text).toContain(`  Office:        ${officeId}, "Azul Assessoria"\n`);
      expect(text).toContain('  Owner now:     account active, "Ana Titular"\n');
      expect(text).toContain('  Takes over:    account active, "Bia Colega"\n');
      expect(text).toContain('  Open request:  one, to another member. It is dropped\n');
      // Paid on 5 January 2099, for 30 days.
      expect(text).toContain('  Plan:          in effect, paid until 04/02/2099 (Brasília).');
      expect(text).toMatch(/\n {2}--confirm [0-9a-f]{10}\n$/);
      expect(asked).toEqual([]);
    });

    it('starting it creates no collection and no index, also in a database with nothing in it', async () => {
      const first = await createPassOwnershipApp(empty, { clock: app.harness.clock, gateway });
      try {
        expect((await first.run({ email: 'bia@example.test' })).code).toBe(1);

        expect(await wholeDatabase(first.connection)).toEqual({});
      } finally {
        await first.close();
      }
    });

    it.each(['deactivated', 'closed'])('shows a present owner who is %s', async (status) => {
      await setStatus(ana, status);

      const { text } = await writesNothing(() => run(bia));

      expect(text).toContain(`  Owner now:     account ${status}, "Ana Titular"\n`);
    });

    it('SC-15: neither output has an address, and the Logger has no name and no code', async () => {
      await subscribe();
      const logger = spyOnLogger();

      const shown = await run(bia);
      const code = /--confirm (\w+)/.exec(shown.text)?.[1] ?? '';
      gateway.onCall = () => Promise.reject(new Error(`refused for ${ana.email}`));
      const owed = await run(bia, code);
      gateway.onCall = undefined;
      const already = await run(bia, code);
      const refusals = [
        await script.run({ email: 'ninguem@example.test' }),
        await run(ana, code),
        await run(admin),
      ];

      const texts = [shown, owed, already, ...refusals];
      expect(texts.map((one) => one.code)).toEqual([0, 2, 0, 1, 1, 1]);
      for (const { text } of texts) expect(text).not.toContain('@');
      expectNoneLogged(logger.loggedText(), [
        'Azul Assessoria',
        'Ana Titular',
        'Bia Colega',
        '@',
        code,
      ]);
      expect(logger.loggedText()).toContain(
        `offices:pass-ownership: passed, office ${officeId}, from ${ids.ana} to ${ids.bia}`,
      );
      expect(logger.loggedText()).toContain('offices:pass-ownership: refused, ACCOUNT_NOT_FOUND');
    });
  });

  describe('the change', () => {
    it('BR-011-43: the two change roles, and the office records who, to whom, when, and that the operator did it', async () => {
      const { code, text } = await pass(bia);

      expect(code).toBe(0);
      expect(text).toContain(
        'Done: the ownership was passed.\n' +
          `  Office:        ${officeId}, "Azul Assessoria"\n` +
          '  Owner now:     account active, "Bia Colega"\n',
      );
      expect(await roles()).toEqual(biaOwns());
      expect((await officeRow())?.['ownerChanges']).toEqual([
        { from: oid(ids.ana), to: oid(ids.bia), byOperator: true, at: now() },
      ]);
      // BR-002-15: on the next request, with the session each one had.
      expect((await app.as(bia).get('/api/office').expect(200)).body).toMatchObject({
        role: 'owner',
      });
      expect((await app.as(ana).get('/api/office').expect(200)).body).toMatchObject({
        role: 'member',
        ownerName: 'Bia Colega',
      });
    });

    it.each(['deactivated', 'closed'])('from an owner who is %s (Q21)', async (status) => {
      await setStatus(ana, status);

      expect((await pass(bia)).code).toBe(0);

      expect(await roles()).toEqual(biaOwns());
    });

    it('in an office with no owner: nobody passed it, and the release is owed all the same', async () => {
      const { customerId } = await subscribe();
      await app.offices.end(ana);

      const { code } = await pass(bia);

      expect(code).toBe(0);
      expect(await roles()).toEqual(biaOwns().slice(1));
      expect((await officeRow())?.['ownerChanges']).toEqual([
        { to: oid(ids.bia), byOperator: true, at: now() },
      ]);
      expect(gateway.paymentMethodsOf(customerId)).toEqual([]);
    });

    it('BR-009-22: a deactivated owner is then closed by an admin, which was refused before', async () => {
      const close = () =>
        answerOf(
          app.as(admin).post(`/api/admin/accounts/${ana.id}/close`).send({
            reason: 'Pedido por e-mail ficticio',
            confirmEmail: ana.email,
          }),
        );
      await setStatus(ana, 'deactivated');
      expect(await close()).toMatchObject({
        status: 409,
        body: { code: 'ACCOUNT_OWNS_OFFICE_WITH_ACTIVE_MEMBER' },
      });

      expect((await pass(bia)).code).toBe(0);

      expect((await close()).status).toBe(200);
      expect(await roles()).toEqual(biaOwns().slice(1));
    });

    it('drops the request that was open inside the product: nobody accepts it any more', async () => {
      await ask(ana, ids.caio);

      expect((await pass(bia)).code).toBe(0);

      expect(await officeRow()).not.toHaveProperty('ownerRequest');
      expect(await accept(caio)).toMatchObject({ status: 404 });
      expect(await roles()).toEqual(biaOwns());
    });

    it('is the change made inside the product, field by field, but for who did it', async () => {
      /** An office of two, with a plan and a request open to the colleague. */
      const anOffice = async () => {
        const [owner, colleague] = [await account('Ana Titular'), await account('Bia Colega')];
        const id = await app.offices.create('Azul Assessoria', owner);
        const from = (await app.offices.store.activeMembershipOf(owner.id))?.id ?? '';
        const to = (await app.offices.join(id, colleague)).id;
        const plan = await subscribe(id, owner);
        expect((await ask(owner, to)).status).toBe(200);
        return { id, owner, colleague, from, to, plan };
      };
      const [inside, byCommand] = [await anOffice(), await anOffice()];

      expect((await accept(inside.colleague)).status).toBe(204);
      expect((await pass(byCommand.colleague)).code).toBe(0);

      /** Everything stored of an office, its people and its plan, with labels in place of ids. */
      const stored = async (of: typeof inside) => {
        const collection = (name: string) => connection.collection(name);
        const people = { $in: [oid(of.owner.id), oid(of.colleague.id)] };
        const found = {
          office: await officeRow(of.id),
          members: await app.offices.memberships
            .find({ ownerId: oid(of.id) })
            .sort({ _id: 1 })
            .toArray(),
          accounts: await collection('users').find({ _id: people }).sort({ _id: 1 }).toArray(),
          subscription: await collection('subscriptions').findOne({ officeId: oid(of.id) }),
          customer: gateway.customer(of.plan.customerId),
          methods: gateway.paymentMethodsOf(of.plan.customerId),
          atProvider: gateway.current(of.plan.providerId),
        };
        const labels = new Map([
          [of.id, 'office'],
          [of.owner.id, 'ana'],
          [of.colleague.id, 'bia'],
          [of.from, 'membership of ana'],
          [of.to, 'membership of bia'],
          [of.owner.email, 'e-mail of ana'],
          [of.colleague.email, 'e-mail of bia'],
          [String((found.subscription as mongo.BSON.Document)['_id']), 'subscription'],
        ]);
        // Random, or the database's own clock.
        const own = ['password', 'code', 'subscriptionRef', 'createdAt', 'updatedAt'];
        let json = JSON.stringify(found, (key, value: unknown) =>
          own.includes(key) ? typeof value : value,
        );
        for (const [id, label] of labels) json = json.replaceAll(id, label);
        return JSON.parse(json) as Record<string, Record<string, unknown>>;
      };
      const [accepted, commanded] = [await stored(inside), await stored(byCommand)];
      const at = now().toISOString();
      const change = { from: 'membership of ana', to: 'membership of bia', at };
      expect(accepted['office']?.['ownerChanges']).toEqual([{ ...change, by: change.from }]);
      expect(commanded['office']?.['ownerChanges']).toEqual([{ ...change, byOperator: true }]);
      for (const one of [accepted, commanded]) delete one['office']?.['ownerChanges'];
      expect(commanded).toEqual(accepted);
      expect(commanded['subscription']).toMatchObject({ ownerChangedAt: at });
    });
  });

  describe('what it refuses, with nothing written', () => {
    const refused = async (act: () => ReturnType<typeof run>, refusal: string) => {
      const { code, text } = await writesNothing(act);
      expect(text).toMatch(new RegExp(`^Refused \\(${refusal}\\): `));
      expect(text).toMatch(/\nNothing was changed\.\n$/);
      expect(code).toBe(1);
    };

    // The dry run and the real one, which decides again by itself.
    describe.each([
      ['the dry run', undefined],
      ['--confirm', NO_CODE],
    ])('%s', (_label, code) => {
      it('no account with this address', async () => {
        const request = { email: 'ninguem@example.test', ...(code ? { code } : {}) };
        await refused(() => script.run(request), 'ACCOUNT_NOT_FOUND');
      });

      it('an account in no office, and one who left', async () => {
        const dora = await account('Dora Fora');
        await refused(() => run(dora, code), 'OFFICE_MEMBER_NOT_FOUND');
        await app.as(bia).post('/api/office/leave').expect(204);
        await refused(() => run(bia, code), 'OFFICE_MEMBER_NOT_FOUND');
      });

      it('a member of another office than the one in --office', async () => {
        const other = await app.offices.create('Verde Assessoria', await account('Eva Titular'));
        await refused(() => run(bia, code, other), 'OFFICE_MEMBER_NOT_FOUND');
      });

      it('a deactivated account', async () => {
        await setStatus(bia, 'deactivated');
        await refused(() => run(bia, code), 'OFFICE_HANDOVER_TARGET_INACTIVE');
      });

      it('a closed account, also before its membership ended', async () => {
        await setStatus(bia, 'closed');
        await refused(() => run(bia, code), 'OFFICE_MEMBER_NOT_FOUND');
      });
    });

    it('BR-002-21: an admin, in the dry run, and in the change when it was made one after it', async () => {
      const code = await codeFor(bia);
      await app.makeAdmin(bia);

      await refused(() => run(bia), 'ADMIN_ACCOUNT');
      await refused(() => run(bia, code), 'ADMIN_ACCOUNT');
    });

    describe('a code that is out of date', () => {
      it('after another member left', async () => {
        const code = await codeFor(bia);
        await app.as(caio).post('/api/office/leave').expect(204);

        await refused(() => run(bia, code), 'CODE_OUT_OF_DATE');
      });

      it('after the owner passed the office to somebody else inside the product', async () => {
        const code = await codeFor(bia);
        await ask(ana, ids.caio);
        await accept(caio);

        await refused(() => run(bia, code), 'CODE_OUT_OF_DATE');
      });

      it('after the ownership passed and came back: every fact is the same but the turns', async () => {
        const code = await codeFor(bia);
        await ask(ana, ids.caio);
        await accept(caio);
        await ask(caio, ids.ana);
        await accept(ana);

        await refused(() => run(bia, code), 'CODE_OUT_OF_DATE');
      });

      it('after the present owner’s account was reactivated: it was shown as deactivated', async () => {
        await setStatus(ana, 'deactivated');
        const code = await codeFor(bia);
        await setStatus(ana, 'active');

        await refused(() => run(bia, code), 'CODE_OUT_OF_DATE');
      });

      it('after the office got another name', async () => {
        app.sources.plans = {
          [officeId]: { advisorPlanActive: true, readOnly: false, entitlements: ['advisor'] },
        };
        const code = await codeFor(bia);
        await app.as(ana).patch('/api/office').send({ name: 'Verde Assessoria' }).expect(200);

        await refused(() => run(bia, code), 'CODE_OUT_OF_DATE');
      });

      it('after a charge of the plan failed', async () => {
        const { providerId } = await subscribe();
        const code = await codeFor(bia);
        gateway.setSubscription({ ...gateway.current(providerId), status: 'past_due' });
        await sync.handleProviderEvent({
          id: `evt_due_${providerId}`,
          type: 'subscription.changed',
          subscriptionId: providerId,
        });

        await refused(() => run(bia, code), 'CODE_OUT_OF_DATE');
        expect(asked).toEqual([]);
      });

      it('after the request that was shown ran out', async () => {
        await ask(ana, ids.caio);
        const code = await codeFor(bia);
        const before = now();
        app.harness.clock.advance(7 * DAY);
        try {
          await refused(() => run(bia, code), 'CODE_OUT_OF_DATE');
        } finally {
          app.harness.clock.set(before);
        }
      });

      it('the code of another person, of another office, and one that was used', async () => {
        const forCaio = await codeFor(caio);
        await refused(() => run(bia, forCaio), 'CODE_OUT_OF_DATE');
        const code = await codeFor(bia);
        await run(bia, code);
        expect((await pass(ana)).code).toBe(0); // back to Ana, by the operator

        await refused(() => run(bia, code), 'CODE_OUT_OF_DATE');
      });
    });

    it('--office with the office of the person is no obstacle', async () => {
      expect((await writesNothing(() => run(bia, undefined, officeId))).code).toBe(0);
    });
  });

  it('ADR-006: an office that has an owner is never given a second one', async () => {
    const passing = app.offices.transaction((session) =>
      app.offices.store.passOwnership({ officeId, from: null, to: ids.bia }, session),
    );

    await expect(passing).rejects.toMatchObject({ code: 11000 });
  });

  it('ADR-006: what the change decides on is read inside its transaction', async () => {
    const code = await codeFor(bia);
    const get = script.moduleRef.get.bind(script.moduleRef);
    const members = vi.spyOn(get(OfficeMembershipsStore, { strict: false }), 'activeMembersOf');
    const accounts = vi.spyOn(get(UsersService, { strict: false }), 'memberFactsOf');

    expect((await run(bia, code)).code).toBe(0);

    // The later reads are of the release, after the commit.
    for (const first of [members.mock.calls[0], accounts.mock.calls[0]]) {
      expect(first?.[1]?.constructor.name).toBe('ClientSession');
    }
  });

  it('the script starts none of the jobs', () => {
    const job = () => script.moduleRef.get(SubscriptionsReconcileJob, { strict: false });

    expect(job).toThrow('could not find');
  });

  it('a failure in the middle leaves nothing of the change', async () => {
    const code = await codeFor(bia);
    const release = script.moduleRef.get(SubscriptionsRepository, { strict: false });
    vi.spyOn(release, 'markReleaseOwed').mockRejectedValue(new Error('injected'));

    await writesNothing(async () => {
      await expect(run(bia, code)).rejects.toThrow('injected');
    });
  });

  describe('BR-012-31: the plan, after the change', () => {
    it('in effect: the card is gone, the renewal stopped, and the provider has the new owner', async () => {
      const { providerId, customerId } = await subscribe();

      const { code, text } = await pass(bia);

      expect(code).toBe(0);
      expect(text).toMatch(
        /Done: .*\n {2}Office: .*\n {2}Owner now: .*\n\nNow removing .*\n.*\n\nFinished: /,
      );
      expect(gateway.paymentMethodsOf(customerId)).toEqual([]);
      expect(gateway.customer(customerId).holder).toEqual({
        accountId: bia.id,
        name: 'Bia Colega',
        email: bia.email,
      });
      expect(gateway.renew(providerId)).toBe('ended');
      expect(await subscriptionRow()).not.toHaveProperty('releaseOwedSince');
    });

    it('lapsed: the card goes too', async () => {
      const { providerId, customerId } = await subscribe();
      gateway.setSubscription({
        ...gateway.current(providerId),
        status: 'canceled',
        endedAt: now(),
      });
      await sync.handleProviderEvent({
        id: `evt_end_${providerId}`,
        type: 'subscription.changed',
        subscriptionId: providerId,
      });
      expect((await run(bia)).text).toContain('  Plan:          ended. ');

      expect((await pass(bia)).code).toBe(0);

      expect(gateway.paymentMethodsOf(customerId)).toEqual([]);
    });

    it('none: there is nothing to ask the provider', async () => {
      expect((await run(bia)).text).toContain('  Plan:          none\n');

      expect((await pass(bia)).code).toBe(0);

      expect(asked).toEqual([]);
    });

    it('the provider fails: exit 2, and the ownership stays passed; the same command finishes it', async () => {
      const { customerId } = await subscribe();
      const code = await codeFor(bia);
      gateway.onCall = () => Promise.reject(new Error('unreachable'));

      const owed = await run(bia, code);

      expect(owed.code).toBe(2);
      expect(owed.text).toContain('Not finished: ');
      expect(await roles()).toEqual(biaOwns());
      expect(gateway.paymentMethodsOf(customerId)).toHaveLength(1);
      expect((await run(bia, code)).code).toBe(2); // still down
      gateway.onCall = undefined;

      // The dry run only says it. The change is there already, and it is not made or recorded again.
      asked.length = 0;
      const said = await writesNothing(() => run(bia));
      expect(said).toMatchObject({
        code: 0,
        text: expect.stringContaining('is still being removed') as string,
      });
      expect(asked).toEqual([]);
      const before = await officeRow();
      const again = await run(bia, code);

      expect(again.code).toBe(0);
      expect(again.text).toMatch(
        /^Nothing to pass: .*\n.*\n.*\nThe ownership was not changed\.\n\nNow removing [^]*Finished: /,
      );
      expect(await officeRow()).toEqual(before);
      expect(gateway.paymentMethodsOf(customerId)).toEqual([]);
    });

    it('or the repair of the platform finishes it', async () => {
      const { customerId } = await subscribe();
      const code = await codeFor(bia);
      gateway.onCall = () => Promise.reject(new Error('unreachable'));
      expect((await run(bia, code)).code).toBe(2);
      gateway.onCall = undefined;

      await app.harness.moduleRef
        .get(SubscriptionsReconcileJob, { strict: false })
        .runPayerReleases();

      expect(gateway.paymentMethodsOf(customerId)).toEqual([]);
      const again = await writesNothing(() => run(bia, code));
      expect(again).toMatchObject({ code: 0 });
      expect(again.text).toMatch(/^Nothing to pass: .*\n.*\n.*\nNothing was changed\.\n$/);
    });
  });

  it('while offices are closed: it works with the source that SubscriptionsModule binds today', async () => {
    const { customerId } = await subscribe();
    const today = await createPassOwnershipApp(db, { clock: app.harness.clock, gateway });
    try {
      const code = await codeFor(bia);

      expect((await today.run({ email: bia.email, code })).code).toBe(0);

      expect(await roles()).toEqual(biaOwns());
      expect(gateway.paymentMethodsOf(customerId)).toEqual([]);
    } finally {
      await today.close();
    }
  });

  it('BR-009-22: the owner was closed while every colleague was deactivated, and one comes back', async () => {
    await app.as(ana).delete(`/api/office/members/${ids.caio}`).expect(204);
    await setStatus(ana, 'deactivated');
    await setStatus(bia, 'deactivated');
    const closed = await answerOf(
      app
        .as(admin)
        .post(`/api/admin/accounts/${ana.id}/close`)
        .set('X-Forwarded-For', nextOrigin())
        .send({ reason: 'Pedido ficticio', confirmEmail: ana.email }),
    );
    expect(closed.status).toBe(200);
    await setStatus(bia, 'active');

    expect((await run(bia)).text).toContain('  Owner now:     none\n');
    expect((await pass(bia)).code).toBe(0);

    expect(await roles()).toEqual([[ids.bia, 'owner']]);
  });
});
