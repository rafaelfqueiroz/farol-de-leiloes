import { describe, expect, it } from 'vitest';
import { AccessContext, ActingOwner } from './access-context.js';
import { DomainError } from '../common/errors/domain-error.js';
import {
  accessContextFactory,
  fakeAccessSources,
  type FakeRelationships,
} from '../../test/fakes/fake-access-sources.js';
import { spyOnLogger } from '../../test/support/logger-spy.js';

const ACCOUNT = { userId: 'account-1', isAdmin: false };
const ENDED_AT = new Date('2026-05-01T12:00:00.000Z');

const ACTIVE_PLAN = { advisorPlanActive: true, readOnly: false, entitlements: ['journeys'] };
const LAPSED_PLAN = {
  advisorPlanActive: true,
  readOnly: true,
  entitlements: ['journeys', 'radar'],
};

function contextFor(relationships: FakeRelationships, account = ACCOUNT) {
  const sources = fakeAccessSources(relationships);
  return { sources, built: accessContextFactory(sources).forAccount(account) };
}

describe('AccessContextFactory.forAccount (SPEC-002)', () => {
  it('BR-002-14: an account with no relationship is a searcher with nothing to conduct', async () => {
    const access = await contextFor({}).built;

    expect(access).toMatchObject({
      accountId: 'account-1',
      isAdmin: false,
      personas: ['searcher'],
      memberships: [],
      clientLinks: [],
      selfAdvised: false,
      readOnly: false,
    });
    expect([...access.entitlements]).toEqual([]);
    expect(access.conductedOwners()).toEqual([]);
    expect(access.writableOwners()).toEqual([]);
  });

  it('AR-13 / BR-002-15: reads the sources on every call, so a removal shows on the next request', async () => {
    const sources = fakeAccessSources({
      memberships: [{ officeId: 'office-a' }],
      officePlans: { 'office-a': ACTIVE_PLAN },
    });
    const factory = accessContextFactory(sources);

    const before = await factory.forAccount(ACCOUNT);
    sources.fake.relationships = {};
    const after = await factory.forAccount(ACCOUNT);

    expect(before.hasPersona('advisor')).toBe(true);
    expect(before.conductedOwners()).toEqual([{ ownerType: 'office', ownerId: 'office-a' }]);
    expect(after.hasPersona('advisor')).toBe(false);
    expect(after.conductedOwners()).toEqual([]);
    expect(sources.fake.reads).toBe(2);
  });

  it('BR-002-14 / BR-002-13: builds personas, memberships and entitlements from the plan source', async () => {
    const access = await contextFor({
      memberships: [{ officeId: 'office-a' }],
      officePlans: { 'office-a': ACTIVE_PLAN },
      clientLinks: [
        { officeId: 'office-b', status: 'active' },
        { officeId: 'office-c', status: 'ended', endedAt: ENDED_AT },
      ],
      selfAdvised: true,
      selfAdvisedEntitlements: ['self-journeys'],
    }).built;

    expect(access.personas).toEqual(['searcher', 'advisor', 'investor', 'self_advised']);
    expect(access.memberships).toEqual([
      {
        officeId: 'office-a',
        role: 'member',
        advisorPlanActive: true,
        planLapsed: false,
        readOnly: false,
        readOnlyAtMs: null,
      },
    ]);
    expect(access.clientLinks).toEqual([
      { officeId: 'office-b', status: 'active' },
      { officeId: 'office-c', status: 'ended', endedAtMs: ENDED_AT.getTime() },
    ]);
    expect([...access.entitlements]).toEqual(['journeys', 'self-journeys']);
    expect(access.conductedOwners()).toEqual([
      { ownerType: 'office', ownerId: 'office-a' },
      { ownerType: 'self_advised', ownerId: 'account-1' },
    ]);
  });

  it('BR-002-14: the investor persona can come from a journey as investor (SPEC-016)', async () => {
    const access = await contextFor({ hasJourneyAsInvestor: true }).built;

    expect(access.personas).toEqual(['searcher', 'investor']);
  });

  it('BR-002-10: an office the plan source does not know has no plan, no entitlement and is read-only', async () => {
    const access = await contextFor({ memberships: [{ officeId: 'office-x' }] }).built;

    expect(access.memberships).toEqual([
      {
        officeId: 'office-x',
        role: 'member',
        advisorPlanActive: false,
        planLapsed: true, // BR-012-21: nothing says that a plan is in effect
        readOnly: true,
        readOnlyAtMs: null,
      },
    ]);
    expect(access.personas).toEqual(['searcher']);
    expect(access.conductedOwners()).toEqual([{ ownerType: 'office', ownerId: 'office-x' }]);
    expect(access.writableOwners()).toEqual([]);
  });

  it('BR-012-21, BR-012-28: a lapse within its grace period is kept, with the date as a number (nothing mutable)', async () => {
    const readOnlyAt = new Date('2026-05-11T12:00:00.000Z');
    const access = await contextFor({
      memberships: [{ officeId: 'office-a' }],
      officePlans: { 'office-a': { ...ACTIVE_PLAN, lapsed: true, readOnlyAt } },
    }).built;

    expect(access.memberships[0]).toMatchObject({
      planLapsed: true,
      readOnly: false,
      readOnlyAtMs: readOnlyAt.getTime(),
    });
  });

  it('BR-002-30: a read-only office is read but not written, with or without its entitlements', async () => {
    const access = await contextFor({
      memberships: [{ officeId: 'office-a' }, { officeId: 'office-b' }],
      officePlans: { 'office-a': LAPSED_PLAN, 'office-b': ACTIVE_PLAN },
    }).built;

    expect(access.conductedOwners()).toEqual([
      { ownerType: 'office', ownerId: 'office-a' },
      { ownerType: 'office', ownerId: 'office-b' },
    ]);
    expect(access.writableOwners()).toEqual([{ ownerType: 'office', ownerId: 'office-b' }]);
    expect(access.hasEntitlement('radar')).toBe(true);
    expect(access.canWriteWith('radar')).toBe(false);
    expect(access.canWriteWith('journeys')).toBe(true);
    expect(access.hasEntitlement('calculator')).toBe(false);
  });

  it('a self-advised account writes as itself (no read-only office in the way)', async () => {
    const access = await contextFor({
      memberships: [{ officeId: 'office-a' }],
      officePlans: { 'office-a': LAPSED_PLAN },
      selfAdvised: true,
    }).built;

    expect(access.writableOwners()).toEqual([{ ownerType: 'self_advised', ownerId: 'account-1' }]);
  });

  it('BR-002-21 / BR-002-23: an admin context has no relationship, persona beyond searcher or entitlement', async () => {
    const logger = spyOnLogger();
    const access = await contextFor(
      {
        memberships: [{ officeId: 'office-a' }],
        officePlans: { 'office-a': ACTIVE_PLAN },
        clientLinks: [{ officeId: 'office-b', status: 'active' }],
        selfAdvised: true,
        selfAdvisedEntitlements: ['self-journeys'],
      },
      { userId: 'admin-1', isAdmin: true },
    ).built;

    expect(access).toMatchObject({
      isAdmin: true,
      personas: ['searcher'],
      memberships: [],
      clientLinks: [],
      selfAdvised: false,
    });
    expect([...access.entitlements]).toEqual([]);
    expect(access.conductedOwners()).toEqual([]);
    // SC-15: the operator is told, with no id or data.
    expect(logger.loggedText()).toContain('BR-002-21');
    expect(logger.loggedText()).not.toContain('admin-1');
    expect(logger.loggedText()).not.toContain('office-a');
  });

  it.each([
    ['memberships', { memberships: [{ officeId: 'office-a' }] }],
    ['links', { clientLinks: [{ officeId: 'office-a', status: 'ended' as const }] }],
    ['journeys as investor', { hasJourneyAsInvestor: true }],
    ['self-advised', { selfAdvised: true }],
  ])('BR-002-21: warns about an admin with %s', async (_label, relationships) => {
    const logger = spyOnLogger();
    await contextFor(relationships, { userId: 'admin-1', isAdmin: true }).built;

    expect(logger.loggedText()).toContain('BR-002-21');
  });

  it('does not warn about an admin with no relationship', async () => {
    const logger = spyOnLogger();
    await contextFor({}, { userId: 'admin-1', isAdmin: true }).built;

    expect(logger.loggedText()).toBe('');
  });
});

describe('AccessContext (SPEC-002 AR-13)', () => {
  it('BR-002-11: cannot be built outside AccessContextFactory', () => {
    const Constructor = AccessContext as unknown as new (token: symbol, fields: object) => unknown;

    expect(() => new Constructor(Symbol('AccessContext.mint'), {})).toThrow(
      'AccessContext is built by AccessContextFactory only (AR-13)',
    );
  });

  it('is frozen, and so are its arrays, their items and the entitlement set', async () => {
    const access = await contextFor({
      memberships: [{ officeId: 'office-a' }],
      officePlans: { 'office-a': ACTIVE_PLAN },
      clientLinks: [{ officeId: 'office-b', status: 'ended', endedAt: ENDED_AT }],
    }).built;

    expect(Object.isFrozen(access)).toBe(true);
    expect(Object.isFrozen(access.personas)).toBe(true);
    expect(Object.isFrozen(access.memberships)).toBe(true);
    expect(Object.isFrozen(access.memberships[0])).toBe(true);
    expect(Object.isFrozen(access.clientLinks[0])).toBe(true);
    expect(Object.isFrozen(access.conductedOwners())).toBe(true);
    expect(Object.isFrozen(access.conductedOwners()[0])).toBe(true);
    expect(() => {
      (access as { isAdmin: boolean }).isAdmin = true;
    }).toThrow(TypeError);
    expect(() => {
      (access.personas as string[]).push('advisor');
    }).toThrow(TypeError);
    expect('add' in access.entitlements).toBe(false);
  });

  it('keeps an end date as epoch ms: neither the source Date nor the context can change it', async () => {
    const endedAt = new Date(ENDED_AT.getTime());
    const access = await contextFor({
      clientLinks: [{ officeId: 'office-b', status: 'ended', endedAt }],
    }).built;

    endedAt.setTime(0);
    const link = access.clientLinks[0];

    expect(link?.endedAtMs).toBe(ENDED_AT.getTime());
    expect(Object.values(link ?? {}).some((value) => value instanceof Date)).toBe(false);
    expect(() => {
      (link as { endedAtMs: number }).endedAtMs = 0;
    }).toThrow(TypeError);
  });

  it('exposes the entitlements as a read-only set', async () => {
    const access = await contextFor({
      memberships: [{ officeId: 'office-a' }],
      officePlans: { 'office-a': { ...ACTIVE_PLAN, entitlements: ['journeys', 'radar'] } },
    }).built;
    const seen: string[] = [];

    access.entitlements.forEach((value, same, set) => {
      expect(same).toBe(value);
      expect(set).toBe(access.entitlements);
      seen.push(value);
    });

    expect(access.entitlements.size).toBe(2);
    expect(seen).toEqual(['journeys', 'radar']);
    expect([...access.entitlements.keys()]).toEqual(['journeys', 'radar']);
    expect([...access.entitlements.values()]).toEqual(['journeys', 'radar']);
    expect([...access.entitlements.entries()]).toEqual([
      ['journeys', 'journeys'],
      ['radar', 'radar'],
    ]);
  });
});

describe('AccessContext.resolveActingOwner (SPEC-002 BR-002-11)', () => {
  const WRITABLE = { advisorPlanActive: true, readOnly: false, entitlements: [] };

  async function contextOf(relationships: FakeRelationships) {
    return contextFor(relationships).built;
  }

  it('acts for the only owner the account conducts', async () => {
    const access = await contextOf({
      memberships: [{ officeId: 'office-a' }],
      officePlans: { 'office-a': WRITABLE },
    });

    const acting = access.resolveActingOwner();

    expect(acting.owner).toEqual({ ownerType: 'office', ownerId: 'office-a' });
    expect(acting.context).toBe(access);
    expect(Object.isFrozen(acting)).toBe(true);
    expect(Object.isFrozen(acting.owner)).toBe(true);
  });

  it('acts for itself when self-advised only', async () => {
    const access = await contextOf({ selfAdvised: true });

    expect(access.resolveActingOwner().owner).toEqual({
      ownerType: 'self_advised',
      ownerId: 'account-1',
    });
  });

  it('refuses an account that conducts nothing (FORBIDDEN: no record is involved)', async () => {
    const access = await contextOf({});

    expect(() => access.resolveActingOwner()).toThrow(new DomainError('FORBIDDEN'));
  });

  it('asks an account of several owners to choose, and accepts only its own offices', async () => {
    const access = await contextOf({
      memberships: [{ officeId: 'office-a' }, { officeId: 'office-b' }],
      officePlans: { 'office-a': WRITABLE, 'office-b': WRITABLE },
    });

    expect(() => access.resolveActingOwner()).toThrow(
      new DomainError('VALIDATION_FAILED', { fields: ['officeId'] }),
    );
    expect(access.resolveActingOwner('office-b').owner).toEqual({
      ownerType: 'office',
      ownerId: 'office-b',
    });
    // BR-002-12: an office the account is not in answers like one that does not exist.
    expect(() => access.resolveActingOwner('office-c')).toThrow(new DomainError('NOT_FOUND'));
    expect(() => access.resolveActingOwner('office-c', 'REMINDER_NOT_FOUND')).toThrow(
      new DomainError('REMINDER_NOT_FOUND'),
    );
    expect(() => access.resolveActingOwner({ $ne: null })).toThrow(new DomainError('NOT_FOUND'));
  });

  it('BR-002-30: tells a readable owner from a writable one', async () => {
    const access = await contextOf({
      memberships: [{ officeId: 'office-a' }, { officeId: 'office-r' }],
      officePlans: { 'office-a': WRITABLE, 'office-r': { ...WRITABLE, readOnly: true } },
    });
    const a = { ownerType: 'office' as const, ownerId: 'office-a' };
    const r = { ownerType: 'office' as const, ownerId: 'office-r' };
    const other = { ownerType: 'office' as const, ownerId: 'office-b' };
    const selfAdvisedTwin = { ownerType: 'self_advised' as const, ownerId: 'office-a' };

    expect([a, r, other, selfAdvisedTwin].map((owner) => access.canReadOwner(owner))).toEqual([
      true,
      true,
      false,
      false,
    ]);
    expect([a, r, other].map((owner) => access.canWriteOwner(owner))).toEqual([true, false, false]);
  });

  it('an ActingOwner cannot be built outside the context', () => {
    const Constructor = ActingOwner as unknown as new (...args: unknown[]) => ActingOwner;

    expect(() => new Constructor(Symbol('forged'), { ownerType: 'office', ownerId: 'x' })).toThrow(
      /resolveActingOwner only/,
    );
  });
});

describe('the office role (SPEC-011 BR-011-05)', () => {
  const contextOf = (relationships: FakeRelationships, account = ACCOUNT) =>
    contextFor(relationships, account).built;
  const inOffice = (role: 'owner' | 'member', plan = ACTIVE_PLAN) =>
    contextOf({
      memberships: [{ officeId: 'office-a', role }],
      officePlans: { 'office-a': plan },
    });

  it('the owner passes, with the office they own, also while it is read-only (BR-011-38)', async () => {
    const owner = await inOffice('owner');
    const lapsed = await inOffice('owner', LAPSED_PLAN);

    expect(owner.requireOfficeOwner()).toMatchObject({ officeId: 'office-a', role: 'owner' });
    expect(lapsed.requireOfficeOwner()).toMatchObject({ officeId: 'office-a', readOnly: true });
    expect(owner.requireOfficeMembership()).toBe(owner.memberships[0]);
  });

  it('a member is told only the owner may do it (OFFICE_OWNER_REQUIRED), and is still a member', async () => {
    const member = await inOffice('member');

    expect(() => member.requireOfficeOwner()).toThrow(new DomainError('OFFICE_OWNER_REQUIRED'));
    expect(member.requireOfficeMembership()).toMatchObject({ officeId: 'office-a' });
  });

  const OWNER_REQUIRED = new DomainError('OFFICE_OWNER_REQUIRED');

  it('resolveOwnedOffice: the owner acts for their office, named or not, also a read-only one', async () => {
    const owner = await inOffice('owner', LAPSED_PLAN);
    const office = { ownerType: 'office', ownerId: 'office-a' };

    expect(owner.resolveOwnedOffice().owner).toEqual(office);
    expect(owner.resolveOwnedOffice('office-a').owner).toEqual(office);
    expect(owner.resolveOwnedOffice().context).toBe(owner);
  });

  it('resolveOwnedOffice: a member is told only the owner may, and any other office stays NOT_FOUND (AR-14)', async () => {
    const member = await inOffice('member');
    const owner = await inOffice('owner');

    expect(() => member.resolveOwnedOffice()).toThrow(OWNER_REQUIRED);
    expect(() => member.resolveOwnedOffice('office-a')).toThrow(OWNER_REQUIRED);
    for (const access of [member, owner]) {
      expect(() => access.resolveOwnedOffice('office-b')).toThrow(new DomainError('NOT_FOUND'));
    }
  });

  it('resolveOwnedOffice: of two offices, the role is the one in the office that is named', async () => {
    const access = await contextOf({
      memberships: [
        { officeId: 'office-a', role: 'owner' },
        { officeId: 'office-b', role: 'member' },
      ],
    });

    expect(access.resolveOwnedOffice('office-a').owner.ownerId).toBe('office-a');
    expect(() => access.resolveOwnedOffice('office-b')).toThrow(OWNER_REQUIRED);
  });

  it('BR-002-25: resolveOwnedOffice lets the support view read what the account reads, and no more', async () => {
    const viewOf = async (role: 'owner' | 'member') => {
      const factory = accessContextFactory(
        fakeAccessSources({ memberships: [{ officeId: 'office-a', role }] }),
      );
      return factory.supportGrantView(await factory.forAccount(ACCOUNT));
    };

    expect((await viewOf('owner')).resolveOwnedOffice().owner.ownerId).toBe('office-a');
    const ofMember = await viewOf('member');
    expect(() => ofMember.resolveOwnedOffice()).toThrow(OWNER_REQUIRED);
  });

  it.each([
    ['no office', {}, false],
    ['only a client link', { clientLinks: [{ officeId: 'office-a', status: 'active' }] }, false],
    ['self-advised, no office', { selfAdvised: true }, false],
    [
      'an admin, whatever the source says (BR-002-21)',
      { memberships: [{ officeId: 'office-a', role: 'owner' }] },
      true,
    ],
  ] as [string, FakeRelationships, boolean][])(
    '%s: FORBIDDEN, the answer every office route gives today',
    async (_label, relationships, isAdmin) => {
      const access = await contextOf(relationships, { userId: 'account-1', isAdmin });

      expect(() => access.requireOfficeMembership()).toThrow(new DomainError('FORBIDDEN'));
      expect(() => access.requireOfficeOwner()).toThrow(new DomainError('FORBIDDEN'));
      expect(() => access.resolveOwnedOffice()).toThrow(new DomainError('FORBIDDEN'));
    },
  );

  it.each([
    ['of an active office', ACTIVE_PLAN],
    ['of a lapsed one', LAPSED_PLAN],
  ])(
    'BR-002-25: the support view of the owner %s reads the office and owns nothing (FORBIDDEN)',
    async (_label, plan) => {
      const sources = fakeAccessSources({
        memberships: [{ officeId: 'office-a', role: 'owner' }],
        officePlans: { 'office-a': plan },
      });
      const factory = accessContextFactory(sources);
      const view = factory.supportGrantView(await factory.forAccount(ACCOUNT));

      expect(() => view.requireOfficeOwner()).toThrow(new DomainError('FORBIDDEN'));
      expect(view.requireOfficeMembership()).toMatchObject({ officeId: 'office-a' });
    },
  );

  it('BR-002-15: a former owner loses the rights on the next request', async () => {
    const sources = fakeAccessSources({ memberships: [{ officeId: 'office-a', role: 'owner' }] });
    const factory = accessContextFactory(sources);
    const before = await factory.forAccount(ACCOUNT);
    sources.fake.relationships = { memberships: [{ officeId: 'office-a', role: 'member' }] };
    const after = await factory.forAccount(ACCOUNT);

    expect(before.requireOfficeOwner().officeId).toBe('office-a');
    expect(() => after.requireOfficeOwner()).toThrow(new DomainError('OFFICE_OWNER_REQUIRED'));
  });
});

describe('AccessContextFactory.supportGrantView (SPEC-002 BR-002-25, DL-002-04)', () => {
  const relationships: FakeRelationships = {
    memberships: [{ officeId: 'office-a' }],
    officePlans: { 'office-a': ACTIVE_PLAN },
    clientLinks: [{ officeId: 'office-b', status: 'ended', endedAt: ENDED_AT }],
    selfAdvised: true,
    selfAdvisedEntitlements: ['calculator'],
  };

  it('reads exactly what the context reads, writes nothing, and is marked a grant view', async () => {
    const { sources, built } = contextFor(relationships);
    const ctx = await built;

    const view = accessContextFactory(sources).supportGrantView(ctx);

    expect(view).not.toBe(ctx);
    expect(view.readOnly).toBe(true);
    expect(view.viaSupportGrant).toBe(true);
    expect(ctx.readOnly).toBe(false);
    expect(ctx.viaSupportGrant).toBe(false);
    expect({ ...view, entitlements: [...view.entitlements] }).toMatchObject({
      accountId: ctx.accountId,
      isAdmin: ctx.isAdmin,
      personas: ctx.personas,
      memberships: ctx.memberships,
      clientLinks: ctx.clientLinks,
      selfAdvised: true,
      entitlements: [...ctx.entitlements],
    });
    expect(view.clientLinks[0]?.endedAtMs).toBe(ENDED_AT.getTime());
    expect(view.conductedOwners()).toEqual(ctx.conductedOwners());
    expect(view.writableOwners()).toEqual([]);
    expect(view.canWriteWith('journeys')).toBe(false);
    expect(ctx.canWriteWith('journeys')).toBe(true);
    expect(view.canWriteOwner({ ownerType: 'office', ownerId: 'office-a' })).toBe(false);
    expect(Object.isFrozen(view)).toBe(true);
  });

  it('keeps an active link without an end date', async () => {
    const { sources, built } = contextFor({
      clientLinks: [{ officeId: 'office-b', status: 'active' }],
    });

    const view = accessContextFactory(sources).supportGrantView(await built);

    expect(view.clientLinks).toEqual([{ officeId: 'office-b', status: 'active' }]);
  });

  it('BR-002-21: never views an admin, nor a view again (programming errors)', async () => {
    const { sources, built } = contextFor({});
    const factory = accessContextFactory(sources);
    const admin = await factory.forAccount({ userId: 'admin-1', isAdmin: true });
    const view = factory.supportGrantView(await built);

    expect(() => factory.supportGrantView(admin)).toThrow('BR-002-21');
    expect(() => factory.supportGrantView(view)).toThrow('BR-002-21');
  });
});
