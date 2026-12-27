// SPEC-009 BR-009-10, BR-009-12 / BR-002-24: the admin's side of support requests over hand-written fakes
// (TS-03): the refusals, what the detail carries and what a close does. The routes, the real repository
// and the real grants run in test/integration/admin-support-requests.spec.ts.
import { describe, expect, it } from 'vitest';
import type { AccessContext } from '../access/access-context.js';
import type {
  OpenedGrant,
  SupportGrantEndReason,
  SupportGrantService,
} from '../admin-access/support-grant.service.js';
import { FakeClock, HOUR } from '../../test/fakes/fake-clock.js';
import { FakeSupportRequestsRepository } from '../../test/fakes/fake-support-requests-repository.js';
import { FakeUsersService } from '../../test/fakes/fake-users-service.js';
import { SupportAdminService } from './support-admin.service.js';

type Deps = ConstructorParameters<typeof SupportAdminService>;

const ADMIN = '64b7f0000000000000000a01';
const REQUESTER = '64b7f0000000000000000b01';
const UNKNOWN = '64b7f0000000000000000fff';
const OPENED = new Date('2099-01-15T12:00:00.000Z');
const admin = { accountId: ADMIN, isAdmin: true } as unknown as AccessContext;
const notAdmin = { accountId: REQUESTER, isAdmin: false } as unknown as AccessContext;

class FakeGrants implements Pick<
  SupportGrantService,
  'open' | 'ownGrantFor' | 'otherGrantHolderFor' | 'endForSupportRequest'
> {
  readonly opened: string[] = [];
  readonly ended: Array<[string, SupportGrantEndReason]> = [];
  own: OpenedGrant | null = null;
  other: Awaited<ReturnType<SupportGrantService['otherGrantHolderFor']>> = null;

  open: SupportGrantService['open'] = (_ctx, supportRequestId) => {
    this.opened.push(supportRequestId);
    return Promise.resolve({
      id: 'grant-1',
      supportRequestId,
      openedAt: OPENED,
      // 7 days after it opened (BR-002-26).
      expiresAt: new Date('2099-01-22T12:00:00.000Z'),
    });
  };

  ownGrantFor: SupportGrantService['ownGrantFor'] = () => Promise.resolve(this.own);

  otherGrantHolderFor: SupportGrantService['otherGrantHolderFor'] = () =>
    Promise.resolve(this.other);

  endForSupportRequest: SupportGrantService['endForSupportRequest'] = (id, reason) => {
    this.ended.push([id, reason]);
    return Promise.resolve(true);
  };
}

async function setup() {
  const requests = new FakeSupportRequestsRepository();
  const clock = new FakeClock(OPENED);
  const users = new FakeUsersService(clock);
  users.seed({
    _id: REQUESTER,
    email: 'pessoa@example.test',
    name: 'Pessoa Ficticia',
    providers: ['local'],
    createdAt: OPENED,
    updatedAt: OPENED,
  });
  const grants = new FakeGrants();
  const service = new SupportAdminService(
    requests as unknown as Deps[0],
    users as unknown as Deps[1],
    grants as unknown as Deps[2],
    clock,
  );
  const requester = { accountId: REQUESTER } as unknown as AccessContext;
  const stored = await requests.createFor(requester, {
    protocol: 'FL-2099-000001',
    subject: 'Assunto ficticio',
    message: '<b>texto</b>',
    allowDataAccess: true,
    openedAt: OPENED,
  });
  return { service, requests, users, grants, clock, id: stored._id.toHexString() };
}

describe('who may call (BR-002-23, AR-14)', () => {
  const routes = {
    list: (s: SupportAdminService, ctx: AccessContext) => s.list(ctx, { page: 1, pageSize: 20 }),
    detail: (s: SupportAdminService, ctx: AccessContext, id = UNKNOWN) => s.detail(ctx, id),
    close: (s: SupportAdminService, ctx: AccessContext, id = UNKNOWN) => s.close(ctx, id),
    openGrant: async (s: SupportAdminService, ctx: AccessContext, id = UNKNOWN) =>
      s.openGrant(ctx, id),
  };

  it.each(Object.entries(routes))(
    '%s refuses a context that is not an admin’s, changing nothing',
    async (_name, call) => {
      const { service, requests, grants, id } = await setup();

      await expect(call(service, notAdmin, id)).rejects.toMatchObject({ code: 'FORBIDDEN' });

      expect(requests.rows[0]?.status).toBe('open');
      expect([grants.opened, grants.ended]).toEqual([[], []]);
    },
  );

  it.each(['detail', 'close', 'openGrant'] as const)(
    '%s answers NOT_FOUND to a malformed id',
    async (name) => {
      const { service } = await setup();

      await expect(routes[name](service, admin, 'x')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    },
  );
});

describe('the queue and one request (BR-009-10, BR-009-12)', () => {
  it('lists every account’s requests, optionally of one status', async () => {
    const { service } = await setup();

    const all = await service.list(admin, { page: 1, pageSize: 20 });
    const closed = await service.list(admin, { page: 1, pageSize: 20, status: 'closed' });

    expect([all.total, closed.total]).toEqual([1, 0]);
    // BR-009-10: the team answers by email, so each row says who sent it
    expect({ ...all.items[0]?.requester }).toEqual({
      name: 'Pessoa Ficticia',
      email: 'pessoa@example.test',
    });
  });

  it('names no requester for a row whose account is gone', async () => {
    const { service, users } = await setup();
    users.accounts.clear();

    const all = await service.list(admin, { page: 1, pageSize: 20 });

    expect({ ...all.items[0]?.requester }).toEqual({ name: null, email: null });
  });

  it('BR-009-12: names the holder of another admin’s grant and its instants, never a grant id, and who closed it', async () => {
    const { service, users, grants, id } = await setup();
    const colleague = '64b7f0000000000000000c01';
    users.seed({
      _id: colleague,
      email: 'colega@example.test',
      name: 'Colega Ficticio',
      providers: ['local'],
      createdAt: OPENED,
      updatedAt: OPENED,
    });
    grants.other = { adminUserId: colleague, openedAt: OPENED, expiresAt: OPENED };

    const detail = await service.detail(admin, id);

    expect({ ...detail.otherGrant }).toEqual({
      adminName: 'Colega Ficticio',
      openedAt: OPENED,
      expiresAt: OPENED,
    });
    expect(detail.grant).toBeNull();
    expect(detail.closedByName).toBeNull(); // still open

    const closed = await service.close({ ...admin, accountId: colleague } as AccessContext, id);

    expect(closed.closedByName).toBe('Colega Ficticio');
  });

  it('shows the message as typed, the requester’s name and email and this admin’s grant, by an id in any case', async () => {
    const { service, grants, id } = await setup();
    grants.own = { id: 'grant-9', supportRequestId: id, openedAt: OPENED, expiresAt: OPENED };

    const detail = await service.detail(admin, id.toUpperCase());

    expect(detail.id).toBe(id);
    expect(detail.message).toBe('<b>texto</b>');
    expect({ ...detail.requester }).toEqual({
      name: 'Pessoa Ficticia',
      email: 'pessoa@example.test',
    });
    expect(detail.grant?.id).toBe('grant-9');
  });

  it('shows no requester and no grant when there is none', async () => {
    const { service, users, id } = await setup();
    users.accounts.clear();

    const detail = await service.detail(admin, id);

    expect({ ...detail.requester }).toEqual({ name: null, email: null });
    expect(detail.grant).toBeNull();
  });

  it('is NOT_FOUND for an unknown request', async () => {
    const { service } = await setup();

    await expect(service.detail(admin, UNKNOWN)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('close and open a grant (BR-009-12, BR-002-24, BR-002-26)', () => {
  it('closes with the time and the admin and ends the grants; closing again keeps both and ends them again', async () => {
    const { service, requests, grants, clock, id } = await setup();
    clock.advance(HOUR);

    const first = await service.close(admin, id);
    clock.advance(HOUR);
    await service.close(admin, id);

    expect(first.status).toBe('closed');
    // One hour after it was opened.
    expect(requests.rows[0]?.closedAt).toEqual(new Date('2099-01-15T13:00:00.000Z'));
    expect(requests.rows[0]?.closedBy?.toHexString()).toBe(ADMIN);
    expect(grants.ended).toEqual([
      [id, 'closed'],
      [id, 'closed'],
    ]);
  });

  it('closing an unknown request is NOT_FOUND and ends nothing', async () => {
    const { service, grants } = await setup();

    await expect(service.close(admin, UNKNOWN)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(grants.ended).toEqual([]);
  });

  it('opens through the grant service only, with the id in its one spelling', async () => {
    const { service, grants, id } = await setup();

    const grant = await service.openGrant(admin, id.toUpperCase());

    expect(grants.opened).toEqual([id]);
    expect(grant.expiresAt).toEqual(new Date('2099-01-22T12:00:00.000Z'));
  });
});
