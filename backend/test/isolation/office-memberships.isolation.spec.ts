// SPEC-011 BR-011-05, BR-011-14, SPEC-002 BR-002-11, BR-002-12, BR-002-15 (TS-13, TS-15..TS-18): who the
// members of an office are is known to its members only, and only its own owner removes one. Offices A
// and B through /api/office/members, with the real membership source.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { AccessContextFactory } from '../../src/access/access-context.js';
import { DomainError } from '../../src/common/errors/domain-error.js';
import { createOfficesApp, type OfficesApp } from '../support/offices-app.js';
import { useTestDatabase } from '../support/test-database.js';
import { answerOf, RANDOM_ID, type TestAccount } from './support/isolation-app.js';
import { isolationSpecFor } from './support/isolation-spec.js';

isolationSpecFor('OfficeMembershipEntity', () => {
  const db = useTestDatabase();
  let app: OfficesApp;
  let ownerA: TestAccount;
  let memberA: TestAccount;
  let ownerB: TestAccount;
  let memberB: TestAccount;
  let moving: TestAccount;
  let officeA: string;
  let officeB: string;

  const emailsSeenBy = async (who: TestAccount) => {
    const { body } = await app.as(who).get('/api/office/members').expect(200);
    return (body as { items: { email: string }[] }).items.map((item) => item.email).sort();
  };

  beforeAll(async () => {
    app = await createOfficesApp(db);
    [ownerA, memberA, ownerB, memberB, moving] = await app.signUpAll('oa', 'ma', 'ob', 'mb', 'mv');
    officeA = await app.offices.create('Alfa Assessoria', ownerA);
    officeB = await app.offices.create('Beta Assessoria', ownerB);
    await app.offices.join(officeA, memberA);
    await app.offices.join(officeB, memberB);
  });

  afterAll(async () => {
    await app.close();
  });

  it('TS-16: each office lists and counts its own people only', async () => {
    const [a, b] = [[memberA.email, ownerA.email].sort(), [memberB.email, ownerB.email].sort()];

    expect(await emailsSeenBy(ownerA)).toEqual(a);
    expect(await emailsSeenBy(memberA)).toEqual(a);
    expect(await emailsSeenBy(ownerB)).toEqual(b);
    expect(await emailsSeenBy(memberB)).toEqual(b);
    const { body } = await app.as(ownerA).get('/api/office/members').expect(200);
    expect(body).toMatchObject({ total: 2 });
  });

  it('BR-002-11: naming the other office is refused or ignored, never obeyed', async () => {
    const own = await answerOf(app.as(ownerA).get('/api/office/members'));

    expect(
      (await answerOf(app.as(ownerA).get(`/api/office/members?officeId=${officeB}`))).status,
    ).toBe(400);
    expect(
      await answerOf(app.as(ownerA).get('/api/office/members').set('X-Office-Id', officeB)),
    ).toEqual(own);
  });

  it('BR-011-05: the owner of A is the owner of nothing in B, and B’s owner says so of A', async () => {
    const contexts = app.harness.moduleRef.get(AccessContextFactory, { strict: false });
    const contextOf = (who: TestAccount) => contexts.forAccount({ userId: who.id, isAdmin: false });

    const a = await contextOf(ownerA);
    expect(a.requireOfficeOwner().officeId).toBe(officeA);
    expect(a.canReadOwner({ ownerType: 'office', ownerId: officeB })).toBe(false);
    expect(() => a.resolveActingOwner(officeB)).toThrow(new DomainError('NOT_FOUND'));
    expect((await contextOf(ownerB)).requireOfficeOwner().officeId).toBe(officeB);
    const member = await contextOf(memberA);
    expect(() => member.requireOfficeOwner()).toThrow(new DomainError('OFFICE_OWNER_REQUIRED'));
  });

  it('BR-002-12: the owner of A cannot remove a member of B: the same 404 as nobody, and nothing changes', async () => {
    const rowsOfB = () =>
      app.offices.memberships
        .find({ ownerId: new Types.ObjectId(officeB) })
        .sort({ _id: 1 })
        .toArray();
    const before = await rowsOfB();
    const missing = await answerOf(app.as(ownerA).delete(`/api/office/members/${RANDOM_ID}`));

    expect(missing).toEqual({
      status: 404,
      body: { code: 'OFFICE_MEMBER_NOT_FOUND', context: {} },
    });
    expect(before).toHaveLength(2);
    for (const row of before) {
      expect(
        await answerOf(app.as(ownerA).delete(`/api/office/members/${row['_id'].toHexString()}`)),
      ).toEqual(missing);
    }
    expect(await rowsOfB()).toEqual(before);
    expect(await emailsSeenBy(ownerB)).toEqual([memberB.email, ownerB.email].sort());
  });

  it('TS-18, BR-002-15: whoever moves from A to B sees B on the next request, and A no more', async () => {
    await app.offices.join(officeA, moving);
    expect(await emailsSeenBy(moving)).toContain(ownerA.email);

    await app.offices.end(moving);
    expect(await answerOf(app.as(moving).get('/api/office/members'))).toEqual({
      status: 403,
      body: { code: 'FORBIDDEN', context: {} },
    });

    await app.offices.join(officeB, moving);
    expect(await emailsSeenBy(moving)).toEqual([memberB.email, moving.email, ownerB.email].sort());
    expect(await emailsSeenBy(ownerA)).toEqual([memberA.email, ownerA.email].sort());
  });
});
