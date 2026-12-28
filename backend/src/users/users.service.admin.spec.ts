// SPEC-009 BR-009-13, BR-009-15, BR-009-17, BR-009-19: the account administration's reads and writes of
// UsersService over a hand-written fake of the model (TS-01, TS-03): what each query asks for and what
// each answer means. The same methods run against MongoDB in test/integration/admin-accounts.spec.ts and
// account-status-sessions.spec.ts, which is where the conditional updates are proven (TS-02).
import { describe, expect, it, vi } from 'vitest';
import { Types } from 'mongoose';
import { FakeQuery } from '../../test/fakes/fake-query.js';
import { serverOperators } from '../common/mongo/query-safety.js';
import { UsersService } from './users.service.js';

type ServiceDeps = ConstructorParameters<typeof UsersService>;

const ID = '64b7f0000000000000000a01';
const OTHER = '64b7f0000000000000000a02';
const CREATED = new Date('2099-01-15T12:00:00.000Z');

const row = (overrides: Record<string, unknown> = {}) => ({
  _id: new Types.ObjectId(ID),
  name: 'Pessoa Ficticia',
  email: 'pessoa@example.test',
  createdAt: CREATED,
  ...overrides,
});

function build(model: Record<string, unknown>) {
  return new UsersService(model as unknown as ServiceDeps[0]);
}

describe('deactivateAccount / reactivateAccount (BR-009-15, BR-009-17)', () => {
  const change = (changed: unknown, current: unknown = null) => {
    const findOneAndUpdate = vi.fn().mockReturnValue(new FakeQuery(changed));
    const findOne = vi.fn().mockReturnValue(new FakeQuery(current));
    return { service: build({ findOneAndUpdate, findOne }), findOneAndUpdate, findOne };
  };

  it.each([
    ['deactivateAccount', 'deactivated'],
    ['reactivateAccount', 'active'],
  ] as const)('%s writes %s and moves the credential version in one update', async (method, to) => {
    const { service, findOneAndUpdate } = change({ _id: ID });

    expect(await service[method](ID)).toEqual({ result: 'changed' });

    expect(findOneAndUpdate.mock.calls[0]?.[1]).toEqual({
      $set: { status: to },
      $inc: { credentialVersion: 1 },
    });
  });

  it('joins the caller’s transaction when it gives a session', async () => {
    const { service, findOneAndUpdate, findOne } = change(null, { status: 'closed' });
    const session = {} as never;

    expect(await service.deactivateAccount(ID, { session })).toEqual({
      result: 'conflict',
      status: 'closed',
    });

    expect(findOneAndUpdate.mock.calls[0]?.[2]).toEqual({ returnDocument: 'after', session });
    expect(findOne.mock.calls[0]?.[2]).toEqual({ session });
  });

  it('a missing status reads as active in the conflict (AR-28)', async () => {
    const { service } = change(null, {});

    expect(await service.reactivateAccount(ID)).toEqual({ result: 'conflict', status: 'active' });
  });

  it('is not_found for an unknown account, and for a malformed id without asking the database', async () => {
    const { service, findOneAndUpdate } = change(null, null);

    expect(await service.deactivateAccount(ID)).toEqual({ result: 'not_found' });
    findOneAndUpdate.mockClear();
    expect(await service.deactivateAccount('nao-e-um-id')).toEqual({ result: 'not_found' });
    expect(findOneAndUpdate).not.toHaveBeenCalled();
  });
});

describe('recordAdminAction (BR-009-19)', () => {
  const write = (matchedCount: number) => {
    const updateOne = vi.fn().mockReturnValue(new FakeQuery({ matchedCount }));
    return { service: build({ updateOne }), updateOne };
  };

  it('counts one change on an account that is still an active admin, leaving updatedAt alone', async () => {
    const { service, updateOne } = write(1);
    const session = {} as never;

    expect(await service.recordAdminAction(ID, { session })).toBe(true);

    expect(updateOne.mock.calls[0]?.[0]).toMatchObject({
      _id: { $eq: ID },
      isAdmin: { $eq: true },
    });
    expect(updateOne.mock.calls[0]?.slice(1)).toEqual([
      { $inc: { adminActionCount: 1 } },
      { timestamps: false, session },
    ]);
  });

  it('is false when the account is no longer an active admin, and for a malformed id', async () => {
    const { service, updateOne } = write(0);

    expect(await service.recordAdminAction(ID)).toBe(false);
    expect(updateOne.mock.calls[0]?.[2]).toEqual({ timestamps: false });
    updateOne.mockClear();
    expect(await service.recordAdminAction('x')).toBe(false);
    expect(updateOne).not.toHaveBeenCalled();
  });
});

describe('an active admin remains (BR-009-19, #194)', () => {
  const session = { id: 'session' };
  function guarded(isActiveAdmin: boolean, others: number) {
    const findOne = vi.fn().mockReturnValue(new FakeQuery(isActiveAdmin ? { _id: ID } : null));
    const updateOne = vi.fn().mockReturnValue(new FakeQuery({ matchedCount: others }));
    const service = build({
      findOne,
      updateOne,
      db: { transaction: (work: (s: unknown) => Promise<unknown>) => work(session) },
    });
    return { service, findOne, updateOne };
  }

  it('writes ANOTHER active admin, in the session, when the account is an active admin', async () => {
    const { service, updateOne } = guarded(true, 1);

    expect(await service.ensureAnotherActiveAdmin(ID, { session: session as never })).toBe(true);

    // ANOTHER admin, and an ACTIVE one by the bar of AdminGuard (SC-09), a missing status
    // included (AR-28).
    expect(updateOne.mock.calls[0]?.[0]).toEqual({
      _id: serverOperators({ $ne: ID }),
      isAdmin: { $eq: true },
      emailVerified: { $eq: true },
      status: serverOperators({ $in: ['active', null] }),
    });
    expect(updateOne.mock.calls[0]?.slice(1)).toEqual([
      { $inc: { adminActionCount: 1 } },
      { timestamps: false, session },
    ]);
  });

  it('is false when no other active admin exists', async () => {
    expect(await guarded(true, 0).service.ensureAnotherActiveAdmin(ID)).toBe(false);
  });

  it('asks nothing of an account that is no active admin, or of a malformed id', async () => {
    const { service, findOne, updateOne } = guarded(false, 0);

    expect(await service.ensureAnotherActiveAdmin(ID)).toBe(true);
    findOne.mockClear();
    expect(await service.ensureAnotherActiveAdmin('x')).toBe(true);
    expect(findOne).not.toHaveBeenCalled();
    expect(updateOne).not.toHaveBeenCalled();
  });

  it('closing and revoking the only active admin answer last_admin and write nothing', async () => {
    const { service, updateOne } = guarded(true, 0);

    const mayClose = vi.fn();
    expect(await service.closeAccountKeepingAnAdmin(ID, CREATED, 0, mayClose)).toBe('last_admin');
    expect(mayClose).not.toHaveBeenCalled();
    expect(await service.revokeAdminCapabilityKeepingAnAdmin(ID)).toBe('last_admin');
    // Only the two checks: no revoke write followed (the close is a findOneAndUpdate, not faked).
    expect(updateOne).toHaveBeenCalledTimes(2);
  });

  describe('BR-010-13: whoever may refuse a closure is asked inside its transaction', () => {
    const closing = (closed: boolean, status = 'closed') => {
      const findOneAndUpdate = vi.fn().mockReturnValue(new FakeQuery(closed ? { _id: ID } : null));
      const findOne = vi
        .fn()
        .mockReturnValueOnce(new FakeQuery(null)) // no active admin: nothing to keep
        .mockReturnValue(new FakeQuery({ status }));
      return build({
        findOne,
        findOneAndUpdate,
        db: { transaction: (work: (s: unknown) => Promise<unknown>) => work(session) },
      });
    };

    it('once the account is closed in it, with its session; a refusal is thrown out of it', async () => {
      const mayClose = vi.fn().mockResolvedValue(undefined);
      expect(await closing(true).closeAccountKeepingAnAdmin(ID, CREATED, 0, mayClose)).toBe(
        'closed',
      );
      expect(mayClose).toHaveBeenCalledExactlyOnceWith(session);

      mayClose.mockRejectedValue(new Error('wait'));
      await expect(
        closing(true).closeAccountKeepingAnAdmin(ID, CREATED, 0, mayClose),
      ).rejects.toThrow('wait');
    });

    it.each([
      ['closed', 'already_closed'],
      ['active', 'stale_credentials'],
    ])('and not when nothing was closed (%s: %s)', async (status, outcome) => {
      const mayClose = vi.fn();

      expect(
        await closing(false, status).closeAccountKeepingAnAdmin(ID, CREATED, 0, mayClose),
      ).toBe(outcome);

      expect(mayClose).not.toHaveBeenCalled();
    });
  });

  it.each([
    [1, 'revoked'],
    [0, 'no_match'],
  ])('a revoke whose write matches %i answers %s', async (matched, result) => {
    const { service, updateOne } = guarded(false, matched);

    expect(await service.revokeAdminCapabilityKeepingAnAdmin(ID)).toBe(result);
    expect(updateOne.mock.calls[0]?.[2]).toEqual({ session });
  });
});

describe('searchAccounts (BR-009-13, SC-10)', () => {
  const search = (rows: unknown[], total = rows.length) => {
    const query = new FakeQuery(rows);
    const find = vi.fn().mockReturnValue(query);
    const countDocuments = vi.fn().mockReturnValue(new FakeQuery(total));
    return { service: build({ find, countDocuments }), find, query };
  };

  it.each([
    ['email', ['email']],
    ['name', ['$or']],
  ] as const)('an %s search looks at %j, with the terms escaped', async (kind, keys) => {
    const { service, find } = search([]);

    await service.searchAccounts({ kind, text: 'a.b*' }, { page: 2, pageSize: 5 });

    const filter = find.mock.calls[0]?.[0] as { $and: Array<Record<string, unknown>> };
    const match = filter.$and[2] ?? {};
    expect(Object.keys(match)).toEqual(keys);
    expect(JSON.stringify(match)).toContain('a\\\\.b\\\\*');
  });

  it('answers rows of the list fields, a missing name as null and a missing status as active', async () => {
    const { service, query } = search(
      [row(), row({ _id: new Types.ObjectId(OTHER), name: undefined, status: 'closed' })],
      7,
    );

    const result = await service.searchAccounts(
      { kind: 'name', text: 'pessoa' },
      { page: 2, pageSize: 5 },
    );

    expect(result).toEqual({
      total: 7,
      items: [
        {
          id: ID,
          name: 'Pessoa Ficticia',
          email: 'pessoa@example.test',
          status: 'active',
          createdAt: CREATED,
        },
        {
          id: OTHER,
          name: null,
          email: 'pessoa@example.test',
          status: 'closed',
          createdAt: CREATED,
        },
      ],
    });
    expect(query.calls['skip']).toEqual([[5]]);
    expect(query.calls['limit']).toEqual([[5]]);
    expect(query.calls['select']).toEqual([['name email status createdAt']]);
  });
});

describe('findAccountRecord (BR-009-13)', () => {
  const record = (found: unknown) => {
    const findOne = vi.fn().mockReturnValue(new FakeQuery(found));
    return { service: build({ findOne }), findOne };
  };

  it('answers the record fields, with the defaults of an account written before them', async () => {
    const { service } = record(row());

    expect(await service.findAccountRecord(ID)).toEqual({
      id: ID,
      name: 'Pessoa Ficticia',
      email: 'pessoa@example.test',
      phone: null,
      createdAt: CREATED,
      providers: [],
      emailVerified: false,
      status: 'active',
      isAdmin: false,
    });
  });

  it('keeps what is stored', async () => {
    const { service } = record(
      row({
        phone: '+5500000000000',
        providers: ['local'],
        emailVerified: true,
        status: 'deactivated',
        isAdmin: true,
      }),
    );

    expect(await service.findAccountRecord(ID)).toMatchObject({
      phone: '+5500000000000',
      providers: ['local'],
      emailVerified: true,
      status: 'deactivated',
      isAdmin: true,
    });
  });

  it('a purged account has no name, address or phone, whatever is stored', async () => {
    const { service } = record(
      row({ status: 'closed', purgedAt: CREATED, phone: '+5500000000000' }),
    );

    expect(await service.findAccountRecord(ID)).toMatchObject({
      name: null,
      email: null,
      phone: null,
    });
  });

  it('is null for a missing name, for an unknown account and for a malformed id', async () => {
    expect(await record(row({ name: undefined })).service.findAccountRecord(ID)).toMatchObject({
      name: null,
    });
    expect(await record(null).service.findAccountRecord(ID)).toBeNull();
    const { service, findOne } = record(row());
    expect(await service.findAccountRecord('nao-e-um-id')).toBeNull();
    expect(findOne).not.toHaveBeenCalled();
  });
});

describe('namesOf (BR-009-17)', () => {
  it('answers the current names by id, leaving out an account with none', async () => {
    const find = vi
      .fn()
      .mockReturnValue(
        new FakeQuery([row(), row({ _id: new Types.ObjectId(OTHER), name: undefined })]),
      );

    const names = await build({ find }).namesOf([ID, ID, OTHER, 'nao-e-um-id']);

    expect([...names]).toEqual([[ID, 'Pessoa Ficticia']]);
  });

  it('asks nothing for no valid id', async () => {
    const find = vi.fn();

    expect((await build({ find }).namesOf(['x'])).size).toBe(0);
    expect(find).not.toHaveBeenCalled();
  });
});

describe('recordRelationshipChange (SPEC-011, BR-002-21)', () => {
  const session = { id: 'session' } as never;
  const write = (matchedCount: number) => {
    const updateOne = vi.fn().mockReturnValue(new FakeQuery({ matchedCount }));
    return { service: build({ updateOne }), updateOne };
  };

  it('writes the account inside the transaction, only while it is active and not an admin', async () => {
    const { service, updateOne } = write(1);

    expect(await service.recordRelationshipChange(ID, session)).toBe(true);

    expect(updateOne.mock.calls).toEqual([
      [
        {
          _id: { $eq: ID },
          // AR-28: a missing flag is not an admin, a missing status is active.
          isAdmin: serverOperators({ $ne: true }),
          status: serverOperators({ $in: ['active', null] }),
        },
        { $inc: { relationshipChangeCount: 1 } },
        { timestamps: false, session },
      ],
    ]);
  });

  it('is false when nothing matched, and for a malformed id, which is never queried', async () => {
    const { service, updateOne } = write(0);

    expect(await service.recordRelationshipChange(ID, session)).toBe(false);
    updateOne.mockClear();
    expect(await service.recordRelationshipChange('x', session)).toBe(false);
    expect(updateOne).not.toHaveBeenCalled();
  });
});

describe('memberFactsOf (SPEC-011 BR-011-14)', () => {
  it('answers name, email, confirmation and status by id, and reads no other field', async () => {
    const rows = [
      { _id: new Types.ObjectId(ID), name: 'Ana', email: 'ana@example.test', emailVerified: true },
      {
        _id: new Types.ObjectId(OTHER),
        name: 'Bia',
        email: 'bia@example.test',
        status: 'deactivated',
      },
    ];
    const query = new FakeQuery(rows);
    const select = vi.spyOn(query, 'select');
    const find = vi.fn().mockReturnValue(query);

    const facts = await build({ find }).memberFactsOf([ID, OTHER, ID, 'x']);

    // A missing status is active (AR-28), a missing confirmation is no confirmation.
    expect([...facts]).toEqual([
      [ID, { name: 'Ana', email: 'ana@example.test', emailVerified: true, status: 'active' }],
      [
        OTHER,
        { name: 'Bia', email: 'bia@example.test', emailVerified: false, status: 'deactivated' },
      ],
    ]);
    expect(select).toHaveBeenCalledWith('name email emailVerified status');
    expect(find.mock.calls[0]?.[0]).toEqual({
      _id: serverOperators({ $in: [new Types.ObjectId(ID), new Types.ObjectId(OTHER)] }),
      purgedAt: serverOperators({ $exists: false }),
    });
  });

  it('asks nothing for no id', async () => {
    const find = vi.fn();

    expect((await build({ find }).memberFactsOf(['x'])).size).toBe(0);
    expect(find).not.toHaveBeenCalled();
  });
});
