// SPEC-009 BR-009-13, BR-009-14: a search and a record are logged BEFORE anything is read for the answer,
// and the record is assembled from exactly the sources BR-009-13 names, over hand-written fakes (TS-03).
// The routes, the projections and the log run on MongoDB in test/integration/admin-accounts.spec.ts.
import { describe, expect, it } from 'vitest';
import type { AccessContext, AccessContextFactory } from '../access/access-context.js';
import type { AccountLookupLogger, LoggedSearch } from '../admin-access/account-lookup-logger.js';
import type { SubscriptionsService } from '../subscriptions/subscriptions.service.js';
import type { AccountRecordFacts } from '../users/user-account.js';
import type { UsersService } from '../users/users.service.js';
import type {
  AccountStatusEventsRepository,
  StoredAccountStatusEvent,
} from './account-status-events.repository.js';
import type { AccountStatusReasonsRepository } from './account-status-reasons.repository.js';
import { AdminAccountsService } from './admin-accounts.service.js';
import type { AccountOfficesSource } from '../offices/contracts/account-offices.source.js';

type Deps = ConstructorParameters<typeof AdminAccountsService>;

const ADMIN = '64b7f0000000000000000a01';
const OTHER_ADMIN = '64b7f0000000000000000a03';
const TARGET = '64b7f0000000000000000a02';
const AT = new Date('2099-01-15T12:00:00.000Z');
const admin = { accountId: ADMIN, isAdmin: true } as unknown as AccessContext;
const ACCOUNT: AccountRecordFacts = {
  id: TARGET,
  name: 'Pessoa Ficticia',
  email: 'pessoa@example.test',
  phone: null,
  createdAt: AT,
  providers: ['local'],
  emailVerified: true,
  status: 'deactivated',
  isAdmin: false,
};

class World {
  account: AccountRecordFacts | null = ACCOUNT;
  plan: { code: string; status: 'ACTIVE' } | null = { code: 'advisor_5', status: 'ACTIVE' };
  logDown = false;
  /** The texts still stored, by entry id; a purge empties it. */
  texts = new Map([['e1', 'Motivo']]);
  /** What was logged and what was read, in order. */
  readonly steps: string[] = [];

  log(step: string): Promise<void> {
    if (this.logDown) return Promise.reject(new Error('log down'));
    this.steps.push(step);
    return Promise.resolve();
  }
}

class FakeAccounts implements Pick<
  UsersService,
  'searchAccounts' | 'findAccountRecord' | 'namesOf'
> {
  constructor(private readonly world: World) {}

  searchAccounts: UsersService['searchAccounts'] = (search, page) => {
    this.world.steps.push(`search ${search.kind} ${search.text} page ${page.page}`);
    return Promise.resolve({ items: [], total: 11 });
  };

  findAccountRecord: UsersService['findAccountRecord'] = () => Promise.resolve(this.world.account);

  /** Only one of the two admins of the history still has a name. */
  namesOf: UsersService['namesOf'] = () => Promise.resolve(new Map([[ADMIN, 'Admin Ficticio']]));
}

class FakeLookups implements Pick<AccountLookupLogger, 'logSearch' | 'logView'> {
  constructor(private readonly world: World) {}

  logSearch(adminUserId: string, search: LoggedSearch): Promise<void> {
    return this.world.log(`log search by ${adminUserId} ${search.kind} ${search.terms}`);
  }

  logView(adminUserId: string, accountId: string): Promise<void> {
    return this.world.log(`log view by ${adminUserId} of ${accountId}`);
  }
}

const events: StoredAccountStatusEvent[] = [
  { id: 'e2', action: 'reactivated', adminUserId: OTHER_ADMIN, hasReason: false, at: AT },
  { id: 'e1', action: 'deactivated', adminUserId: ADMIN, hasReason: true, at: AT },
];

function build() {
  const world = new World();
  const history: Pick<AccountStatusEventsRepository, 'historyOf'> = {
    historyOf: () => Promise.resolve(events),
  };
  const reasons: Pick<AccountStatusReasonsRepository, 'textsOf'> = {
    textsOf: (accountId, eventIds) => {
      world.steps.push(`texts of ${accountId} for ${eventIds.join(',')}`);
      return Promise.resolve(world.texts);
    },
  };
  const contexts: Pick<AccessContextFactory, 'forAccount'> = {
    forAccount: () => Promise.resolve({ personas: ['searcher'] } as unknown as AccessContext),
  };
  const subscriptions: Pick<SubscriptionsService, 'displayedPlanOfAccount'> = {
    displayedPlanOfAccount: (accountId, officeIds) => {
      world.steps.push(`plan of ${accountId} in ${officeIds.join(',')}`);
      return Promise.resolve(world.plan);
    },
  };
  const offices: AccountOfficesSource = {
    officesOf: () => Promise.resolve([{ id: 'office-1', name: 'Escritorio Ficticio' }]),
  };
  const service = new AdminAccountsService(
    new FakeAccounts(world) as unknown as Deps[0],
    history as Deps[1],
    new FakeLookups(world) as unknown as Deps[2],
    contexts as Deps[3],
    subscriptions as Deps[4],
    offices,
    reasons as Deps[6],
  );
  return { service, world };
}

describe('search (BR-009-13, BR-009-14)', () => {
  it.each([
    ['maria', 'name'],
    ['maria@exemplo.test', 'email'],
  ])('logs "%s" as a %s search before it searches, and pages the answer', async (q, kind) => {
    const { service, world } = build();

    const page = await service.search(admin, { q, page: 2, pageSize: 5 });

    expect(world.steps).toEqual([
      `log search by ${ADMIN} ${kind} ${q}`,
      `search ${kind} ${q} page 2`,
    ]);
    expect(page).toEqual({ items: [], total: 11, page: 2, pageSize: 5 });
  });

  it('does not search when the log cannot be written', async () => {
    const { service, world } = build();
    world.logDown = true;

    await expect(service.search(admin, { q: 'maria', page: 1, pageSize: 20 })).rejects.toThrow(
      'log down',
    );
    expect(world.steps).toEqual([]);
  });
});

describe('record (BR-009-13, BR-009-14, BR-009-17)', () => {
  it('logs the view, then assembles exactly the listed fields, each admin with their current name', async () => {
    const { service, world } = build();

    const record = await service.record(admin, TARGET);

    expect(world.steps).toEqual([
      `log view by ${ADMIN} of ${TARGET}`,
      `texts of ${TARGET} for e2,e1`,
      `plan of ${TARGET} in office-1`,
    ]);
    expect(JSON.parse(JSON.stringify(record))).toEqual({
      id: TARGET,
      name: 'Pessoa Ficticia',
      email: 'pessoa@example.test',
      phone: null,
      createdAt: '2099-01-15T12:00:00.000Z',
      signInMethods: ['password'],
      emailConfirmed: true,
      status: 'deactivated',
      personas: ['searcher'],
      offices: [{ id: 'office-1', name: 'Escritorio Ficticio' }],
      plan: { code: 'advisor_5', status: 'ACTIVE' },
      history: [
        {
          action: 'reactivated',
          adminId: OTHER_ADMIN,
          adminName: null,
          reason: '',
          at: '2099-01-15T12:00:00.000Z',
        },
        {
          action: 'deactivated',
          adminId: ADMIN,
          adminName: 'Admin Ficticio',
          reason: 'Motivo',
          at: '2099-01-15T12:00:00.000Z',
        },
      ],
    });
  });

  it('BR-010-15: an entry whose text was removed says reason null; an entry with none stays empty', async () => {
    const { service, world } = build();
    world.texts = new Map();

    const record = await service.record(admin, TARGET);

    expect(record.history.map((entry) => [entry.action, entry.reason])).toEqual([
      ['reactivated', ''],
      ['deactivated', null],
    ]);
  });

  it('has no plan when there is none', async () => {
    const { service, world } = build();
    world.plan = null;

    expect((await service.record(admin, TARGET)).plan).toBeNull();
  });

  it.each(['x', TARGET])('is NOT_FOUND, logging nothing, for %s with no account', async (id) => {
    const { service, world } = build();
    world.account = null;

    await expect(service.record(admin, id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(world.steps).toEqual([]);
  });

  it('reads nothing more when the log cannot be written', async () => {
    const { service, world } = build();
    world.logDown = true;

    await expect(service.record(admin, TARGET)).rejects.toThrow('log down');
    expect(world.steps).toEqual([]);
  });
});
