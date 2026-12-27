// SPEC-009 BR-009-15..BR-009-19: the order and the refusals of a deactivation and a reactivation, over
// hand-written in-memory fakes of every collaborator (TS-03). The fake transaction puts the account and
// the history back when its body throws; that MongoDB really commits the two together, and what two
// changes do at once, is proven on a replica set in test/integration/admin-accounts.spec.ts (TS-02).
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AccessContext } from '../access/access-context.js';
import type { SupportGrantService } from '../admin-access/support-grant.service.js';
import type { AuthService } from '../auth/auth.service.js';
import type { AccountClosureService } from '../privacy/rights/account-closure.service.js';
import type { RemindersService } from '../reminders/reminders.service.js';
import type { AccountRecordFacts } from '../users/user-account.js';
import type { UsersService } from '../users/users.service.js';
import { DomainError } from '../common/errors/domain-error.js';
import { AccountClosureGuardRegistry } from '../privacy/registry/account-closure-guard-registry.js';
import { FakeClock } from '../../test/fakes/fake-clock.js';
import { expectNoneLogged, spyOnLogger } from '../../test/support/logger-spy.js';
import type { AccountStatusEventsRepository } from './account-status-events.repository.js';
import type { AccountStatusReasonsRepository } from './account-status-reasons.repository.js';
import { AccountStatusService } from './account-status.service.js';

type Deps = ConstructorParameters<typeof AccountStatusService>;

const ADMIN = '64b7f0000000000000000a01';
const TARGET = '64b7f0000000000000000a0b';
const NOW = new Date('2099-01-15T12:00:00.000Z');
const admin = { accountId: ADMIN, isAdmin: true } as unknown as AccessContext;

type Status = AccountRecordFacts['status'];

/** What every fake writes to, so a spec reads what happened and in which order. */
class World {
  /** The target's status; null when there is no such account. */
  status: Status | null = 'active';
  actingAdminActive = true;
  email: string | null = 'pessoa@example.test';
  history: Parameters<AccountStatusEventsRepository['append']>[0][] = [];
  reasons: Parameters<AccountStatusReasonsRepository['add']>[0][] = [];
  readonly steps: string[] = [];
  /** The steps that fail, by name; each fails the number of times listed. */
  readonly failures: string[] = [];

  run(step: string): Promise<void> {
    this.steps.push(step);
    const failure = this.failures.indexOf(step);
    if (failure === -1) return Promise.resolve();
    this.failures.splice(failure, 1);
    return Promise.reject(new TypeError(`${step} of ${TARGET} failed`));
  }
}

class FakeAccounts implements Pick<
  UsersService,
  | 'deactivateAccount'
  | 'reactivateAccount'
  | 'closeDeactivatedAccount'
  | 'recordAdminAction'
  | 'findAccountRecord'
> {
  constructor(private readonly world: World) {}

  deactivateAccount: UsersService['deactivateAccount'] = () => this.move('active', 'deactivated');

  reactivateAccount: UsersService['reactivateAccount'] = () => this.move('deactivated', 'active');

  closeDeactivatedAccount: UsersService['closeDeactivatedAccount'] = () =>
    this.move('deactivated', 'closed');

  recordAdminAction: UsersService['recordAdminAction'] = async () => {
    await this.world.run('acting-admin');
    return this.world.actingAdminActive;
  };

  findAccountRecord: UsersService['findAccountRecord'] = async (id) => {
    await this.world.run('read');
    const { status } = this.world;
    if (!status) return null;
    return {
      id,
      name: 'Pessoa Ficticia',
      email: this.world.email,
      phone: null,
      createdAt: NOW,
      providers: ['local'],
      emailVerified: true,
      status,
      isAdmin: false,
    };
  };

  private async move(from: Status, to: Status) {
    await this.world.run('status');
    const { status } = this.world;
    if (!status) return { result: 'not_found' as const };
    if (status !== from) return { result: 'conflict' as const, status };
    this.world.status = to;
    return { result: 'changed' as const };
  }
}

class FakeHistory implements Pick<AccountStatusEventsRepository, 'append'> {
  constructor(private readonly world: World) {}

  append: AccountStatusEventsRepository['append'] = async (entry) => {
    await this.world.run('history');
    this.world.history.push(entry);
    return `event-${this.world.history.length}`;
  };
}

class FakeReasons implements Pick<AccountStatusReasonsRepository, 'add'> {
  constructor(private readonly world: World) {}

  add: AccountStatusReasonsRepository['add'] = async (reason) => {
    await this.world.run('reason');
    this.world.reasons.push(reason);
  };
}

const SESSION = { id: 'session' };

function build(world = new World()) {
  const connection = {
    async transaction(body: (session: object) => Promise<void>) {
      const before = {
        status: world.status,
        history: [...world.history],
        reasons: [...world.reasons],
      };
      try {
        await body(SESSION);
      } catch (error) {
        Object.assign(world, before);
        throw error;
      }
    },
  };
  const auth: Pick<AuthService, 'endAllSessionsAndLinks'> = {
    endAllSessionsAndLinks: () => world.run('sessions'),
  };
  const reminders: Pick<RemindersService, 'cancelDueOfAccount'> = {
    cancelDueOfAccount: async () => {
      await world.run('reminders');
      return 0;
    },
  };
  const grants: Pick<SupportGrantService, 'endAllOfAdmin'> = {
    endAllOfAdmin: async () => {
      await world.run('grants');
      return 0;
    },
  };
  const closure: Pick<AccountClosureService, 'applyClosureEffects'> = {
    applyClosureEffects: async () => {
      await world.run('closure-crash');
      const failed = await world.run('closure-effects').then(
        () => [],
        () => ['exports'],
      );
      return { failedSteps: failed, failedHooks: [] };
    },
  };
  const guards = new AccountClosureGuardRegistry();
  const service = new AccountStatusService(
    connection as unknown as Deps[0],
    new FakeAccounts(world) as unknown as Deps[1],
    new FakeHistory(world) as unknown as Deps[2],
    auth as Deps[3],
    reminders as Deps[4],
    grants as Deps[5],
    new FakeClock(NOW),
    new FakeReasons(world) as unknown as Deps[7],
    closure as Deps[8],
    guards,
  );
  return { service, world, guards };
}

const entry = (action: 'deactivated' | 'reactivated' | 'closed', hasReason: boolean) => ({
  userId: TARGET,
  action,
  adminUserId: ADMIN,
  hasReason,
  at: NOW,
});
const textOfFirstEntry = (text: string) => ({ eventId: 'event-1', userId: TARGET, text });

afterEach(() => vi.restoreAllMocks());

describe('deactivate (BR-009-15, BR-009-19)', () => {
  it('writes the status, the acting admin and the history, then revokes the sessions and ends the grants', async () => {
    const { service, world } = build();

    expect(await service.deactivate(admin, TARGET, 'Motivo ficticio')).toEqual({
      id: TARGET,
      status: 'deactivated',
      at: NOW,
    });

    expect(world.steps).toEqual([
      'status',
      'acting-admin',
      'history',
      'reason',
      'sessions',
      'grants',
    ]);
    expect(world.status).toBe('deactivated');
    expect(world.history).toEqual([entry('deactivated', true)]);
    expect(world.reasons).toEqual([textOfFirstEntry('Motivo ficticio')]);
  });

  it.each(['history', 'reason'])(
    'BR-009-15: a failure writing the %s leaves no status, entry or reason (one transaction)',
    async (step) => {
      const { service, world } = build();
      world.failures.push(step);

      await expect(service.deactivate(admin, TARGET, 'Motivo')).rejects.toThrow(TypeError);

      expect(world.status).toBe('active');
      expect(world.history).toEqual([]);
      expect(world.reasons).toEqual([]);
    },
  );

  it.each([ADMIN, ADMIN.toUpperCase()])(
    'refuses the admin’s own account, spelled %s, before anything is written',
    async (own) => {
      const { service, world } = build();

      await expect(service.deactivate(admin, own, 'Motivo')).rejects.toMatchObject({
        code: 'CANNOT_DEACTIVATE_OWN_ACCOUNT',
      });
      expect(world.steps).toEqual([]);
    },
  );

  it('is NOT_FOUND for a malformed id, touching nothing', async () => {
    const { service, world } = build();

    await expect(service.deactivate(admin, 'x', 'Motivo')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    expect(world.steps).toEqual([]);
  });

  it.each([
    [null, 'NOT_FOUND'],
    ['deactivated', 'ACCOUNT_STATE_CONFLICT'],
    ['closed', 'ACCOUNT_STATE_CONFLICT'],
  ] as const)(
    'an account whose status is %s is %s: no history and nothing after',
    async (status, code) => {
      const { service, world } = build();
      world.status = status;

      await expect(service.deactivate(admin, TARGET, 'Motivo')).rejects.toMatchObject({ code });

      expect(world.history).toEqual([]);
      expect(world.reasons).toEqual([]);
      expect(world.steps).toEqual(['status']);
    },
  );

  it('is FORBIDDEN when the acting admin is no longer an active admin: nothing stays changed', async () => {
    const { service, world } = build();
    world.actingAdminActive = false;

    await expect(service.deactivate(admin, TARGET, 'Motivo')).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });

    expect(world.status).toBe('active');
    expect(world.history).toEqual([]);
    expect(world.steps).toEqual(['status', 'acting-admin']);
  });

  it('stands when revoking the sessions or ending the grants fails, and logs the kind only (SC-15)', async () => {
    const logger = spyOnLogger();
    const { service, world } = build();
    world.failures.push('sessions', 'grants');

    await expect(service.deactivate(admin, TARGET, 'Motivo secreto')).resolves.toMatchObject({
      status: 'deactivated',
    });

    expect(world.status).toBe('deactivated');
    expect(logger.loggedText()).toContain('Sessions of a deactivated account not all revoked');
    expect(logger.loggedText()).toContain('Grants of a deactivated account not all ended');
    expectNoneLogged(logger.loggedText(), [TARGET, 'Motivo secreto']);
  });
});

describe('reactivate (BR-009-17)', () => {
  const deactivated = () => {
    const world = new World();
    world.status = 'deactivated';
    return build(world);
  };

  it('cancels the due reminders and ends the grants BEFORE the status flips, and cancels once more after', async () => {
    const { service, world } = deactivated();

    await expect(service.reactivate(admin, TARGET, 'Nota')).resolves.toEqual({
      id: TARGET,
      status: 'active',
      at: NOW,
    });

    expect(world.steps).toEqual([
      'read',
      'reminders',
      'grants',
      'status',
      'acting-admin',
      'history',
      'reason',
      'reminders',
    ]);
    expect(world.history).toEqual([entry('reactivated', true)]);
    expect(world.reasons).toEqual([textOfFirstEntry('Nota')]);
  });

  it('BR-009-17: without a note the entry says there is none, and no text is stored', async () => {
    const { service, world } = deactivated();

    await service.reactivate(admin, TARGET, '');

    expect(world.history).toEqual([entry('reactivated', false)]);
    expect(world.reasons).toEqual([]);
    expect(world.steps).not.toContain('reason');
  });

  it.each([
    [null, 'NOT_FOUND'],
    ['active', 'ACCOUNT_STATE_CONFLICT'],
    ['closed', 'ACCOUNT_STATE_CONFLICT'],
  ] as const)(
    'an account whose status is %s is %s and nothing of it is touched',
    async (status, code) => {
      const { service, world } = build();
      world.status = status;

      await expect(service.reactivate(admin, TARGET, '')).rejects.toMatchObject({ code });

      expect(world.steps).toEqual(['read']);
    },
  );

  it('is NOT_FOUND for a malformed id', async () => {
    const { service, world } = deactivated();

    await expect(service.reactivate(admin, 'x', '')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(world.steps).toEqual([]);
  });

  it.each(['reminders', 'grants'])(
    'does not reactivate when the %s step before the flip fails',
    async (step) => {
      const { service, world } = deactivated();
      world.failures.push(step);

      await expect(service.reactivate(admin, TARGET, '')).rejects.toThrow(TypeError);

      expect(world.status).toBe('deactivated');
      expect(world.history).toEqual([]);
    },
  );

  it('stands when the SECOND cancellation fails, and logs it', async () => {
    const logger = spyOnLogger();
    const { service, world } = deactivated();
    // Fails the cancellation only once it is asked after the history was written.
    const run = world.run.bind(world);
    world.run = (step) => {
      if (step === 'history') world.failures.push('reminders');
      return run(step);
    };

    await expect(service.reactivate(admin, TARGET, '')).resolves.toMatchObject({
      status: 'active',
    });

    expect(world.status).toBe('active');
    expect(logger.loggedText()).toContain('Reminders due at a reactivation not all cancelled');
    expectNoneLogged(logger.loggedText(), [TARGET]);
  });
});

describe('closeDeactivated (BR-009-22)', () => {
  const ASKED = 'Pedido por e-mail, do endereço cadastrado';
  const EMAIL = 'pessoa@example.test';
  const deactivated = () => {
    const built = build();
    built.world.status = 'deactivated';
    return built;
  };

  it('checks the account, closes it and writes the admin and the history in one transaction, then runs the closure effects', async () => {
    const { service, world } = deactivated();

    expect(await service.closeDeactivated(admin, TARGET, ASKED, EMAIL)).toEqual({
      id: TARGET,
      status: 'closed',
      at: NOW,
    });

    expect(world.steps).toEqual([
      'read',
      'status',
      'acting-admin',
      'history',
      'reason',
      'closure-crash',
      'closure-effects',
    ]);
    expect(world.status).toBe('closed');
    expect(world.history).toEqual([entry('closed', true)]);
    expect(world.reasons).toEqual([textOfFirstEntry(ASKED)]);
  });

  it('BR-009-22: a guard that refuses leaves the account as it was: no entry, no text, no effect', async () => {
    const { service, world, guards } = deactivated();
    const check = vi.fn(async () => {
      await world.run('guard');
      throw new DomainError('ACCOUNT_OWNS_OFFICE_WITH_ACTIVE_MEMBER');
    });
    guards.register({ name: 'offices', check });

    await expect(service.closeDeactivated(admin, TARGET, ASKED, EMAIL)).rejects.toMatchObject({
      code: 'ACCOUNT_OWNS_OFFICE_WITH_ACTIVE_MEMBER',
    });

    expect(check).toHaveBeenCalledExactlyOnceWith({ userId: TARGET, by: 'admin' }, SESSION);
    expect(world.steps).toEqual(['read', 'status', 'acting-admin', 'guard']);
    expect(world.status).toBe('deactivated');
    expect(world.history).toEqual([]);
    expect(world.reasons).toEqual([]);
  });

  it('no guard is asked about a deactivation or a reactivation', async () => {
    const { service, guards } = build();
    const check = vi.fn();
    guards.register({ name: 'offices', check });

    await service.deactivate(admin, TARGET, 'Motivo ficticio');
    await service.reactivate(admin, TARGET, '');

    expect(check).not.toHaveBeenCalled();
  });

  it('accepts the e-mail in another letter case and with spaces around it', async () => {
    const { service, world } = deactivated();

    await service.closeDeactivated(admin, TARGET, ASKED, '  PESSOA@Example.test ');

    expect(world.status).toBe('closed');
  });

  it.each(['not-an-id', '', '64b7f0000000000000000a0'])(
    'a malformed id (%s) is NOT_FOUND and nothing is read or written',
    async (id) => {
      const { service, world } = deactivated();

      await expect(service.closeDeactivated(admin, id, ASKED, EMAIL)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });

      expect(world.steps).toEqual([]);
    },
  );

  it.each([ADMIN, ADMIN.toUpperCase()])(
    'an admin cannot close the account they are signed in with (%s): nothing is read',
    async (id) => {
      const { service, world } = deactivated();

      await expect(service.closeDeactivated(admin, id, ASKED, EMAIL)).rejects.toMatchObject({
        code: 'CANNOT_DEACTIVATE_OWN_ACCOUNT',
      });

      expect(world.steps).toEqual([]);
    },
  );

  it('an unknown account is NOT_FOUND', async () => {
    const { service, world } = build();
    world.status = null;

    await expect(service.closeDeactivated(admin, TARGET, ASKED, EMAIL)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });

    expect(world.history).toEqual([]);
  });

  it.each(['active', 'closed'] as const)(
    'a %s account is ACCOUNT_STATE_CONFLICT: nothing is written and no effect runs',
    async (status) => {
      const { service, world } = build();
      world.status = status;

      await expect(service.closeDeactivated(admin, TARGET, ASKED, EMAIL)).rejects.toMatchObject({
        code: 'ACCOUNT_STATE_CONFLICT',
      });

      expect(world.status).toBe(status);
      expect(world.steps).toEqual(['read']);
    },
  );

  it.each(['outra@example.test', '', 'pessoa@example'])(
    "an e-mail that is not the account's (%j) is ACCOUNT_EMAIL_MISMATCH: nothing is written",
    async (typed) => {
      const { service, world } = deactivated();

      await expect(service.closeDeactivated(admin, TARGET, ASKED, typed)).rejects.toMatchObject({
        code: 'ACCOUNT_EMAIL_MISMATCH',
      });

      expect(world.status).toBe('deactivated');
      expect(world.steps).toEqual(['read']);
    },
  );

  it('BR-009-19: an acting admin who is no longer an active admin when it commits closes nothing', async () => {
    const { service, world } = deactivated();
    world.actingAdminActive = false;

    await expect(service.closeDeactivated(admin, TARGET, ASKED, EMAIL)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });

    expect(world.status).toBe('deactivated');
    expect(world.history).toEqual([]);
    expect(world.steps).not.toContain('closure-effects');
  });

  it.each(['history', 'reason'])(
    'a failure writing the %s leaves the account deactivated, with no entry or text',
    async (step) => {
      const { service, world } = deactivated();
      world.failures.push(step);

      await expect(service.closeDeactivated(admin, TARGET, ASKED, EMAIL)).rejects.toThrow(
        TypeError,
      );

      expect(world.status).toBe('deactivated');
      expect(world.history).toEqual([]);
      expect(world.reasons).toEqual([]);
    },
  );

  it('the account that changed state between the read and the write is ACCOUNT_STATE_CONFLICT', async () => {
    const { service, world } = deactivated();
    // The conditional update is the decider: it runs after the read, and finds it reactivated.
    const read = world.run.bind(world);
    world.run = async (step) => {
      await read(step);
      if (step === 'read') world.status = 'active';
    };

    await expect(service.closeDeactivated(admin, TARGET, ASKED, EMAIL)).rejects.toMatchObject({
      code: 'ACCOUNT_STATE_CONFLICT',
    });

    expect(world.history).toEqual([]);
  });

  it('SC-15, BR-009-22: a closure effect that fails is logged by its name and the closure stands', async () => {
    const { service, world } = deactivated();
    const logs = spyOnLogger();
    world.failures.push('closure-effects');

    expect(await service.closeDeactivated(admin, TARGET, ASKED, EMAIL)).toMatchObject({
      status: 'closed',
    });

    expect(world.status).toBe('closed');
    expect(logs.loggedText()).toContain('exports');
    expectNoneLogged(logs.loggedText(), [TARGET, ADMIN, EMAIL, ASKED]);
  });

  it('SC-15: closure effects that crash outright are logged without their error text, and the closure stands', async () => {
    const { service, world } = deactivated();
    const logs = spyOnLogger();
    world.failures.push('closure-crash');

    expect(await service.closeDeactivated(admin, TARGET, ASKED, EMAIL)).toMatchObject({
      status: 'closed',
    });

    expect(world.status).toBe('closed');
    expectNoneLogged(logs.loggedText(), [TARGET, ADMIN, EMAIL, ASKED]);
  });
});
