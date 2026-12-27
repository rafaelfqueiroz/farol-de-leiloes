// SPEC-011 BR-011-01, SPEC-002 BR-002-11, BR-002-12 (TS-13, TS-15..TS-18): an office is read only by
// its own members. Offices A and B through GET /api/office, with the real membership source.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createOfficesApp, type OfficesApp } from '../support/offices-app.js';
import { useTestDatabase } from '../support/test-database.js';
import { anAccessContext } from '../fakes/fake-access-sources.js';
import { DomainError } from '../../src/common/errors/domain-error.js';
import { answerOf, RANDOM_ID, type TestAccount } from './support/isolation-app.js';
import { isolationSpecFor } from './support/isolation-spec.js';

isolationSpecFor('OfficeEntity', () => {
  const db = useTestDatabase();
  let app: OfficesApp;
  let ownerA: TestAccount;
  let memberA: TestAccount;
  let ownerB: TestAccount;
  let outsider: TestAccount;
  let officeA: string;
  let officeB: string;

  beforeAll(async () => {
    app = await createOfficesApp(db);
    [ownerA, memberA, ownerB, outsider] = await app.signUpAll('oa', 'ma', 'ob', 'out');
    officeA = await app.offices.create('Alfa Assessoria', ownerA);
    officeB = await app.offices.create('Beta Assessoria', ownerB);
    await app.offices.join(officeA, memberA);
  });

  afterAll(async () => {
    await app.close();
  });

  it('TS-16: the members of A read A, the owner of B reads B, and neither sees the other', async () => {
    for (const [who, id, name, other] of [
      [ownerA, officeA, 'Alfa Assessoria', 'Beta'],
      [memberA, officeA, 'Alfa Assessoria', 'Beta'],
      [ownerB, officeB, 'Beta Assessoria', 'Alfa'],
    ] as const) {
      const { body } = await app.as(who).get('/api/office').expect(200);

      expect(body).toMatchObject({ id, name });
      expect(JSON.stringify(body)).not.toContain(other);
    }
  });

  it('BR-002-11: an office id in the path, the query or a header chooses nothing', async () => {
    const own = await answerOf(app.as(ownerA).get('/api/office'));

    expect(await answerOf(app.as(ownerA).get(`/api/office?officeId=${officeB}`))).toEqual(own);
    expect(await answerOf(app.as(ownerA).get('/api/office').set('X-Office-Id', officeB))).toEqual(
      own,
    );
    const foreign = await answerOf(app.as(ownerA).get(`/api/office/${officeB}`));
    const missing = await answerOf(app.as(ownerA).get(`/api/office/${RANDOM_ID}`));
    expect(foreign.status).toBe(404);
    expect(foreign).toEqual(missing);
  });

  it('BR-002-12: a foreign office is the same nothing as a missing one, and cannot be changed', async () => {
    const ctx = await anAccessContext(ownerA.id, {
      memberships: [{ officeId: officeA, role: 'owner' }],
      officePlans: {
        [officeA]: { advisorPlanActive: true, readOnly: false, entitlements: [] },
      },
    });
    const offices = app.offices.repository;

    expect(await offices.findById(ctx, officeB)).toBeNull();
    expect(await offices.findById(ctx, RANDOM_ID)).toBeNull();
    expect((await offices.find(ctx)).map((office) => office.name)).toEqual(['Alfa Assessoria']);
    expect(await offices.count(ctx)).toBe(1);
    await expect(offices.updateById(ctx, officeB, { name: 'Tomado' })).rejects.toEqual(
      new DomainError('NOT_FOUND'),
    );
    expect((await app.as(ownerB).get('/api/office').expect(200)).body).toMatchObject({
      name: 'Beta Assessoria',
    });
  });

  it('TS-17: an account in no office is refused, whatever office it names', async () => {
    const plain = await answerOf(app.as(outsider).get('/api/office'));

    expect(plain).toEqual({ status: 403, body: { code: 'FORBIDDEN', context: {} } });
    expect(await answerOf(app.as(outsider).get(`/api/office?officeId=${officeA}`))).toEqual(plain);
  });
});
