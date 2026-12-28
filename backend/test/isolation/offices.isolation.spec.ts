// SPEC-011 BR-011-01, SPEC-002 BR-002-11, BR-002-12 (TS-13, TS-15..TS-18): an office is read only by
// its own members, and renamed and handed over only by its own people. Offices A and B through /api/office, with the real membership source.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { getConnectionToken } from '@nestjs/mongoose';
import { type Connection, Types } from 'mongoose';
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
    expect(await offices.nameOf(ctx, officeA)).toBe('Alfa Assessoria');
    expect(await offices.nameOf(ctx, officeB)).toBeNull();
    expect((await offices.find(ctx)).map((office) => office.name)).toEqual(['Alfa Assessoria']);
    expect(await offices.count(ctx)).toBe(1);
    await expect(offices.updateById(ctx, officeB, { name: 'Tomado' })).rejects.toEqual(
      new DomainError('NOT_FOUND'),
    );
    expect((await app.as(ownerB).get('/api/office').expect(200)).body).toMatchObject({
      name: 'Beta Assessoria',
    });
  });

  it('BR-011-03: the owner of A renames A and never B, whatever the request names', async () => {
    app.sources.plans = Object.fromEntries(
      [officeA, officeB].map((id) => [
        id,
        { advisorPlanActive: true, readOnly: false, entitlements: [] },
      ]),
    );
    const collection = app.harness.moduleRef
      .get<Connection>(getConnectionToken())
      .collection('offices');
    const rowB = () => collection.findOne({ _id: new Types.ObjectId(officeB) });
    const before = await rowB();

    // By its id in the path there is no such route, and in the body it is an unknown field.
    const foreign = await answerOf(
      app.as(ownerA).patch(`/api/office/${officeB}`).send({ name: 'Tomado' }),
    );
    expect(foreign.status).toBe(404);
    for (const field of ['officeId', 'id', 'ownerId']) {
      expect(
        (
          await answerOf(
            app
              .as(ownerA)
              .patch('/api/office')
              .send({ name: 'Tomado', [field]: officeB }),
          )
        ).status,
      ).toBe(400);
    }
    const renamed = await app
      .as(ownerA)
      .patch(`/api/office?officeId=${officeB}`)
      .set('X-Office-Id', officeB)
      .send({ name: 'Alfa Renomeada' })
      .expect(200);

    expect(renamed.body).toMatchObject({ id: officeA, name: 'Alfa Renomeada' });
    expect(await rowB()).toEqual(before);
    await app.as(ownerA).patch('/api/office').send({ name: 'Alfa Assessoria' }).expect(200);
  });

  it('BR-011-39: nobody of A asks, answers, cancels or sees anything of the ownership of B', async () => {
    const memberB = await app.signUp('mb');
    const { id: idB } = await app.offices.join(officeB, memberB);
    const collection = app.harness.moduleRef
      .get<Connection>(getConnectionToken())
      .collection('offices');
    const rowOf = (id: string) => collection.findOne({ _id: new Types.ObjectId(id) });
    const ROUTE = '/api/office/owner-request';
    const ask = (who: TestAccount, memberId: string) =>
      answerOf(app.as(who).post(ROUTE).send({ memberId }));
    const before = await rowOf(officeB);

    // A member of B is, for the owner of A, the same nobody as an id that does not exist.
    const missing = await ask(ownerA, RANDOM_ID);
    expect(missing).toEqual({
      status: 404,
      body: { code: 'OFFICE_MEMBER_NOT_FOUND', context: {} },
    });
    expect(await ask(ownerA, idB)).toEqual(missing);
    expect(await rowOf(officeB)).toEqual(before);

    await ask(ownerB, idB);
    const open = await rowOf(officeB);
    for (const who of [ownerA, memberA]) {
      const { body } = await app.as(who).get('/api/office').expect(200);
      expect(body).toMatchObject({ id: officeA, ownerRequest: null });
    }
    const calls = [
      answerOf(app.as(ownerA).delete(`${ROUTE}?officeId=${officeB}`).set('X-Office-Id', officeB)),
      answerOf(app.as(ownerA).post(`${ROUTE}/dismiss`).send({ officeId: officeB })),
      answerOf(app.as(memberA).post(`${ROUTE}/accept`).send({ officeId: officeB, memberId: idB })),
      answerOf(app.as(memberA).post(`${ROUTE}/decline`).set('X-Office-Id', officeB)),
      answerOf(app.as(outsider).post(`${ROUTE}/accept`)),
    ];
    expect((await Promise.all(calls)).map(({ status }) => status)).toEqual([
      404, // no open request in A
      204, // nothing to dismiss in A
      404,
      404,
      403,
    ]);
    expect(await rowOf(officeB)).toEqual(open);

    await app.as(memberB).post(`${ROUTE}/accept`).expect(204);
    expect((await app.as(ownerA).get('/api/office').expect(200)).body).toMatchObject({
      role: 'owner',
    });
    expect(await rowOf(officeA)).toMatchObject({ ownerChanges: [] });
  });

  it('TS-17: an account in no office is refused, whatever office it names', async () => {
    const plain = await answerOf(app.as(outsider).get('/api/office'));

    expect(plain).toEqual({ status: 403, body: { code: 'FORBIDDEN', context: {} } });
    expect(await answerOf(app.as(outsider).get(`/api/office?officeId=${officeA}`))).toEqual(plain);
    expect(await answerOf(app.as(outsider).patch('/api/office').send({ name: 'Tomado' }))).toEqual(
      plain,
    );
  });
});
