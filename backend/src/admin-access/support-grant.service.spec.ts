// SPEC-002 BR-002-23..BR-002-26: SupportGrantService over an in-memory grant store (TS-03) and the
// real AccessContextFactory over fake relationships. The HTTP-level proofs, on MongoDB with the
// real partial unique index, are in test/isolation/support-grants.isolation.spec.ts.
import { beforeEach, describe, expect, it } from 'vitest';
import type { AccessContext } from '../access/access-context.js';
import type {
  SupportRequestForGrant,
  SupportRequestSource,
} from '../access/sources/support-request.source.js';
import { DomainError } from '../common/errors/domain-error.js';
import type { UsersService } from '../users/users.service.js';
import {
  accessContextFactory,
  anAccessContext,
  fakeAccessSources,
} from '../../test/fakes/fake-access-sources.js';
import { DAY, FakeClock, MINUTE } from '../../test/fakes/fake-clock.js';
import { grantViewOf } from '../../test/support/grant-view.js';
import type { AdminAccessLogRepository } from './admin-access-log.repository.js';
import type { GrantEndReason } from './domain/grant-validity.js';
import { GrantReadLogger } from './grant-read-logger.js';
import type {
  NewGrant,
  StoredGrant,
  SupportAccessGrantRepository,
} from './support-access-grant.repository.js';
import { SupportGrantRead, SupportGrantService } from './support-grant.service.js';

const ADMIN = '64b7f0000000000000000a01';
const OTHER_ADMIN = '64b7f0000000000000000a02';
const REQUESTER = '64b7f0000000000000000b01';
const ADMIN_REQUESTER = '64b7f0000000000000000b02';
const CLOSED_ACCOUNT = '64b7f0000000000000000b03';
const MISSING_ACCOUNT = '64b7f0000000000000000b04';
const REQUEST = '64b7f0000000000000000c01';
const OTHER_REQUEST = '64b7f0000000000000000c02';
const OFFICE = '64b7f0000000000000000d01';

/** In-memory grants with the partial unique index's rule: one open grant per request. */
class InMemoryGrants {
  rows: StoredGrant[] = [];
  private next = 1;
  /** Makes the next insert lose a race to a grant that ends before it is read. */
  vanishingRival = false;

  insertOpen(grant: NewGrant): Promise<StoredGrant | null> {
    if (this.vanishingRival) {
      this.vanishingRival = false;
      return Promise.resolve(null);
    }
    if (
      this.rows.some((r) => r.supportRequestId === grant.supportRequestId && r.status === 'open')
    ) {
      return Promise.resolve(null);
    }
    const row: StoredGrant = {
      id: `64b7f00000000000000ee${String(this.next++).padStart(3, '0')}`,
      ...grant,
      status: 'open',
    };
    this.rows.push(row);
    return Promise.resolve(row);
  }

  findForAdmin(grantId: string, adminUserId: string): Promise<StoredGrant | null> {
    return Promise.resolve(
      this.rows.find((r) => r.id === grantId && r.adminUserId === adminUserId) ?? null,
    );
  }

  findOpenIdsOfAdmin(adminUserId: string): Promise<string[]> {
    return Promise.resolve(
      this.rows
        .filter((r) => r.adminUserId === adminUserId && r.status === 'open')
        .map((r) => r.id),
    );
  }

  findOpenForSupportRequest(supportRequestId: string): Promise<StoredGrant | null> {
    return Promise.resolve(
      this.rows.find((r) => r.supportRequestId === supportRequestId && r.status === 'open') ?? null,
    );
  }

  endIfOpen(grantId: string, endedAt: Date, endReason: GrantEndReason): Promise<boolean> {
    return Promise.resolve(this.end((r) => r.id === grantId, endedAt, endReason));
  }

  endOpenForSupportRequest(
    supportRequestId: string,
    endedAt: Date,
    endReason: GrantEndReason,
  ): Promise<boolean> {
    return Promise.resolve(
      this.end((r) => r.supportRequestId === supportRequestId, endedAt, endReason),
    );
  }

  private end(match: (r: StoredGrant) => boolean, endedAt: Date, endReason: GrantEndReason) {
    const index = this.rows.findIndex((r) => match(r) && r.status === 'open');
    const row = this.rows[index];
    if (!row) return false;
    this.rows[index] = { ...row, status: 'ended', endedAt, endReason };
    return true;
  }
}

class FakeSupportRequests implements SupportRequestSource {
  requests = new Map<string, SupportRequestForGrant>();

  set(request: SupportRequestForGrant): void {
    this.requests.set(request.id, request);
  }

  findForGrant(id: string): Promise<SupportRequestForGrant | null> {
    return Promise.resolve(this.requests.get(id) ?? null);
  }
}

const shared = (overrides: Partial<SupportRequestForGrant> = {}): SupportRequestForGrant => ({
  id: REQUEST,
  requesterUserId: REQUESTER,
  open: true,
  dataAccessAllowed: true,
  ...overrides,
});

const notFound = new DomainError('NOT_FOUND');
const forbidden = new DomainError('FORBIDDEN');

describe('SupportGrantService (SPEC-002 BR-002-23..BR-002-26)', () => {
  let grants: InMemoryGrants;
  let requests: FakeSupportRequests;
  let clock: FakeClock;
  let service: SupportGrantService;
  let accounts: Map<string, { isAdmin?: boolean; status?: string }>;
  let admin: AccessContext;
  let otherAdmin: AccessContext;

  beforeEach(async () => {
    grants = new InMemoryGrants();
    requests = new FakeSupportRequests();
    clock = new FakeClock();
    accounts = new Map([
      [ADMIN, { isAdmin: true }],
      [OTHER_ADMIN, { isAdmin: true }],
      [REQUESTER, {}],
      [ADMIN_REQUESTER, { isAdmin: true }],
      [CLOSED_ACCOUNT, { status: 'closed' }],
    ]);
    const users = {
      findById: (id: string) => Promise.resolve(accounts.get(id) ?? null),
    } as unknown as UsersService;
    const sources = fakeAccessSources();
    sources.fake.forAccount(REQUESTER, {
      memberships: [{ officeId: OFFICE }],
      officePlans: { [OFFICE]: { advisorPlanActive: true, readOnly: false, entitlements: ['x'] } },
    });
    service = new SupportGrantService(
      grants as unknown as SupportAccessGrantRepository,
      requests,
      users,
      accessContextFactory(sources),
      clock,
    );
    admin = await anAccessContext(ADMIN, {}, true);
    otherAdmin = await anAccessContext(OTHER_ADMIN, {}, true);
    requests.set(shared());
  });

  describe('open (BR-002-24)', () => {
    it('opens a grant for an open request whose requester allowed data access, for 7 days', async () => {
      const opened = await service.open(admin, REQUEST);

      expect(opened).toEqual({
        id: grants.rows[0]?.id,
        supportRequestId: REQUEST,
        openedAt: clock.now(),
        expiresAt: new Date(clock.now().getTime() + 7 * DAY),
      });
      expect(grants.rows[0]).toMatchObject({ adminUserId: ADMIN, requesterUserId: REQUESTER });
    });

    it('is refused to an account without the admin capability (BR-002-23)', async () => {
      const member = await anAccessContext(REQUESTER, { memberships: [{ officeId: OFFICE }] });
      await expect(service.open(member, REQUEST)).rejects.toEqual(forbidden);
    });

    it.each([
      ['a request that does not exist', OTHER_REQUEST, undefined],
      ['a malformed id', 'not-an-id', undefined],
      ['a closed request', REQUEST, shared({ open: false })],
      ['a request without data access allowed', REQUEST, shared({ dataAccessAllowed: false })],
      [
        'a requester who is an admin (BR-002-21)',
        REQUEST,
        shared({ requesterUserId: ADMIN_REQUESTER }),
      ],
      ['a requester no longer active', REQUEST, shared({ requesterUserId: CLOSED_ACCOUNT })],
      ['a requester with no account', REQUEST, shared({ requesterUserId: MISSING_ACCOUNT })],
      ['a requester id that is no id', REQUEST, shared({ requesterUserId: 'nobody' })],
      ['a source answering another request', REQUEST, shared({ id: OTHER_REQUEST })],
    ])('answers %s with the same NOT_FOUND as a nonexistent request', async (_c, id, request) => {
      if (request) {
        requests.requests.clear();
        requests.requests.set(REQUEST, request);
      }
      await expect(service.open(admin, id)).rejects.toEqual(notFound);
      expect(grants.rows).toEqual([]);
    });

    it('is idempotent for the same admin: one grant, the same answer', async () => {
      const first = await service.open(admin, REQUEST);
      clock.advance(MINUTE);
      expect(await service.open(admin, REQUEST)).toEqual(first);
      expect(grants.rows).toHaveLength(1);
    });

    it.each([
      ['deactivated', { isAdmin: true, status: 'deactivated' }],
      ['no longer an admin', { isAdmin: false }],
      ['gone', undefined],
    ])(
      'BR-002-26: a grant whose holder is %s blocks nobody: it is ended as holder_inactive and a new one opens',
      async (_label, holder) => {
        requests.set(shared());
        const held = await service.open(admin, REQUEST);
        if (holder) accounts.set(ADMIN, holder);
        else accounts.delete(ADMIN);

        const opened = await service.open(otherAdmin, REQUEST);

        expect(opened.id).not.toBe(held.id);
        expect(grants.rows.map((row) => [row.id, row.status, row.endReason])).toEqual([
          [held.id, 'ended', 'holder_inactive'],
          [opened.id, 'open', undefined],
        ]);
      },
    );

    it('SPEC-009 BR-009-15: endAllOfAdmin ends every open grant of that admin only, once, and answers how many', async () => {
      requests.set(shared());
      requests.set(shared({ id: OTHER_REQUEST }));
      const mine = await service.open(admin, REQUEST);
      const theirs = await service.open(otherAdmin, OTHER_REQUEST);

      expect(await service.endAllOfAdmin(ADMIN)).toBe(1);
      expect(await service.endAllOfAdmin(ADMIN)).toBe(0);

      expect(grants.rows.map((row) => [row.id, row.status, row.endReason])).toEqual([
        [mine.id, 'ended', 'holder_inactive'],
        [theirs.id, 'open', undefined],
      ]);
    });

    it('takes the support request id in any letter case: it is one request', async () => {
      requests.set(shared());

      const opened = await service.open(admin, REQUEST.toUpperCase());

      expect(opened.supportRequestId).toBe(REQUEST);
    });

    it('answers NOT_FOUND, like a nonexistent request, while another admin holds its open grant (no oracle)', async () => {
      await service.open(admin, REQUEST);
      const nonexistent = await service.open(otherAdmin, OTHER_REQUEST).catch((e: unknown) => e);

      expect(nonexistent).toEqual(notFound);
      await expect(service.open(otherAdmin, REQUEST)).rejects.toEqual(nonexistent);
      expect(grants.rows).toHaveLength(1);
    });

    it('ends an expired open grant in the way and opens a new one', async () => {
      const first = await service.open(admin, REQUEST);
      clock.advance(7 * DAY);

      const second = await service.open(otherAdmin, REQUEST);

      expect(second.id).not.toBe(first.id);
      expect(grants.rows[0]).toMatchObject({ status: 'ended', endReason: 'expired' });
    });

    it('inserts again when the grant it collided with ended in between', async () => {
      grants.vanishingRival = true;
      await service.open(admin, REQUEST);
      expect(grants.rows).toHaveLength(1);
    });

    it('fails as a fault when the grant keeps reappearing', async () => {
      grants.insertOpen = () => Promise.resolve(null);
      grants.findOpenForSupportRequest = () => Promise.resolve(null);
      await expect(service.open(admin, REQUEST)).rejects.toThrow('several attempts');
    });
  });

  describe('otherGrantHolderFor (SPEC-009 BR-009-12, frame b8 of #9)', () => {
    it('names another active admin’s holder and instants, with no grant id and nothing of the requester', async () => {
      await service.open(admin, REQUEST);

      expect(await service.otherGrantHolderFor(otherAdmin, REQUEST.toUpperCase())).toEqual({
        adminUserId: ADMIN,
        openedAt: clock.now(),
        expiresAt: new Date(clock.now().getTime() + 7 * DAY),
      });
    });

    it('is null for the holder, with no grant, for a malformed id and without the admin capability', async () => {
      expect(await service.otherGrantHolderFor(otherAdmin, REQUEST)).toBeNull();
      await service.open(admin, REQUEST);

      expect(await service.otherGrantHolderFor(admin, REQUEST)).toBeNull();
      expect(await service.otherGrantHolderFor(otherAdmin, 'x')).toBeNull();
      const member = await anAccessContext(REQUESTER, {});
      expect(await service.otherGrantHolderFor(member, REQUEST)).toBeNull();
    });

    it.each([
      ['expired', () => clock.advance(7 * DAY)],
      ['its permission was withdrawn', () => requests.set(shared({ dataAccessAllowed: false }))],
      ['its request is closed', () => requests.set(shared({ open: false }))],
      ['its request is gone', () => requests.requests.clear()],
      [
        'its holder is deactivated',
        () => accounts.set(ADMIN, { isAdmin: true, status: 'deactivated' }),
      ],
    ])('is null when %s, and changes no grant', async (_label, change) => {
      await service.open(admin, REQUEST);
      change();

      expect(await service.otherGrantHolderFor(otherAdmin, REQUEST)).toBeNull();
      expect(grants.rows[0]?.status).toBe('open');
    });
  });

  describe('contextForRead (BR-002-25, BR-002-26)', () => {
    it('builds the requester’s current context, read-only, for the grant’s admin', async () => {
      const { id } = await service.open(admin, REQUEST);

      const read = await service.contextForRead(admin, id);

      expect(read).toBeInstanceOf(SupportGrantRead);
      expect(read).toMatchObject({
        grantId: id,
        supportRequestId: REQUEST,
        adminUserId: ADMIN,
        requesterUserId: REQUESTER,
      });
      // BR-002-27: the view is sealed, not a property a handler could read with.
      expect(Object.keys(read).sort()).toEqual(
        ['adminUserId', 'grantId', 'requesterUserId', 'supportRequestId'].sort(),
      );
      expect('context' in read).toBe(false);
      expect(Object.isFrozen(read)).toBe(true);

      const logs = { append: () => Promise.resolve() } as unknown as AdminAccessLogRepository;
      const view = await grantViewOf(new GrantReadLogger(logs, clock), read);
      expect(view.accountId).toBe(REQUESTER);
      expect(view.isAdmin).toBe(false);
      expect(view.readOnly).toBe(true);
      expect(view.viaSupportGrant).toBe(true); // client data only (BR-002-02, BR-002-23)
      expect(view.conductedOwners()).toEqual([{ ownerType: 'office', ownerId: OFFICE }]);
      expect(view.writableOwners()).toEqual([]);
      expect(view.canWriteWith('x')).toBe(false);
    });

    it('is bound to its admin: another admin, a non-admin and a missing id get NOT_FOUND', async () => {
      const { id } = await service.open(admin, REQUEST);
      const member = await anAccessContext(REQUESTER, { memberships: [{ officeId: OFFICE }] });

      await expect(service.contextForRead(otherAdmin, id)).rejects.toEqual(notFound);
      await expect(service.contextForRead(member, id)).rejects.toEqual(notFound);
      await expect(service.contextForRead(admin, OTHER_REQUEST)).rejects.toEqual(notFound);
    });

    it.each([
      ['closed', shared({ open: false }), 'closed'],
      ['withdrawn', shared({ dataAccessAllowed: false }), 'withdrawn'],
      ['gone', undefined, 'closed'],
      ['now naming another requester', shared({ requesterUserId: CLOSED_ACCOUNT }), 'closed'],
    ] as const)(
      'refuses the next read once the request is %s, and records the end',
      async (_case, request, reason) => {
        const { id } = await service.open(admin, REQUEST);
        requests.requests.clear();
        if (request) requests.set(request);

        await expect(service.contextForRead(admin, id)).rejects.toEqual(notFound);
        expect(grants.rows[0]).toMatchObject({ status: 'ended', endReason: reason });
        expect(grants.rows[0]?.endedAt).toEqual(clock.now());
        // Ended for good: an open request again does not reopen it.
        requests.set(shared());
        await expect(service.contextForRead(admin, id)).rejects.toEqual(notFound);
      },
    );

    it('refuses a grant opened 7 days and 1 minute ago, recording the expiry instant', async () => {
      const { id, expiresAt } = await service.open(admin, REQUEST);
      clock.advance(7 * DAY + MINUTE);

      await expect(service.contextForRead(admin, id)).rejects.toEqual(notFound);
      expect(grants.rows[0]).toMatchObject({
        status: 'ended',
        endReason: 'expired',
        endedAt: expiresAt,
      });
    });

    it('refuses at exactly 7 days and accepts a millisecond before', async () => {
      const { id } = await service.open(admin, REQUEST);
      clock.advance(7 * DAY - 1);
      await expect(service.contextForRead(admin, id)).resolves.toBeInstanceOf(SupportGrantRead);
      clock.advance(1);
      await expect(service.contextForRead(admin, id)).rejects.toEqual(notFound);
    });

    it('refuses the view of a requester who became an admin or was closed, without ending it', async () => {
      const { id } = await service.open(admin, REQUEST);
      const findById = (service as unknown as { users: { findById: unknown } }).users;
      findById.findById = () => Promise.resolve({ isAdmin: true });

      await expect(service.contextForRead(admin, id)).rejects.toEqual(notFound);
      expect(grants.rows[0]?.status).toBe('open');
    });
  });

  describe('endForSupportRequest (BR-002-26)', () => {
    it('ends the open grant of the request at the current time, once', async () => {
      const { id } = await service.open(admin, REQUEST);

      expect(await service.endForSupportRequest(REQUEST, 'withdrawn')).toBe(true);
      expect(await service.endForSupportRequest(REQUEST, 'closed')).toBe(false);

      expect(grants.rows[0]).toMatchObject({ status: 'ended', endReason: 'withdrawn' });
      await expect(service.contextForRead(admin, id)).rejects.toEqual(notFound);
    });
  });

  it('a SupportGrantRead cannot be built outside the service', () => {
    const Ctor = SupportGrantRead as unknown as new (token: symbol, fields: object) => unknown;
    expect(() => new Ctor(Symbol('forged'), {})).toThrow('contextForRead only');
  });
});
