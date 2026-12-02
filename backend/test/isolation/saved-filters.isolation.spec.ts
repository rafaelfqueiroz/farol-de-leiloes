// SPEC-002 BR-002-02 / TS-13..TS-17: saved filters are the account's own data. Two accounts through
// the real API: B's filters never reach A's list or count, nor A's duplicate-name check or limit;
// A deleting B's filter answers exactly like a random id and leaves it; an account id planted in
// the request is refused or ignored (BR-002-11).
import { afterAll, beforeAll, expect, it } from 'vitest';
import request from 'supertest';
import { getModelToken } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { SavedFilterEntity } from '../../src/saved-filters/schemas/saved-filter.schema.js';
import { waitForIndexes } from '../support/model-indexes.js';
import { SavedFiltersModule } from '../../src/saved-filters/saved-filters.module.js';
import { useTestDatabase } from '../support/test-database.js';
import {
  answerOf,
  createIsolationApp,
  type IsolationApp,
  RANDOM_ID,
  type TestAccount,
} from './support/isolation-app.js';
import { isolationSpecFor } from './support/isolation-spec.js';

isolationSpecFor('SavedFilterEntity', () => {
  const db = useTestDatabase();
  let app: IsolationApp;
  let a: TestAccount;
  let b: TestAccount;
  let bFilterId = '';

  const listOf = async (account: TestAccount) => {
    const body = (await app.as(account).get('/api/saved-filters').expect(200)).body as {
      items: { _id: string; name: string }[];
      total: number;
    };
    return { names: body.items.map((item) => item.name).sort(), total: body.total };
  };

  beforeAll(async () => {
    // A limit of 2: B's filters must not count towards A's.
    app = await createIsolationApp(db, [SavedFiltersModule], { SAVED_FILTERS_MAX_PER_USER: '2' });
    // AR-15: the limit and the duplicate name are refused by the unique indexes; wait for them (#242).
    await waitForIndexes(
      app.harness.moduleRef.get<Model<unknown>>(getModelToken(SavedFilterEntity.name)),
    );
    [a, b] = await app.signUpAll('a', 'b');
    await app
      .as(b)
      .post('/api/saved-filters')
      .send({ name: 'Natal', filters: { state: 'RN' } })
      .expect(201);
    const created = await app
      .as(b)
      .post('/api/saved-filters')
      .send({ name: 'Recife', filters: { state: 'PE' } })
      .expect(201);
    bFilterId = (created.body as { _id: string })._id;
  });

  afterAll(async () => {
    await app.close();
  });

  it('BR-002-02: B’s filters count neither for A’s duplicate names nor for A’s limit', async () => {
    for (const name of ['Natal', 'Recife']) {
      await app
        .as(a)
        .post('/api/saved-filters')
        .send({ name, filters: { state: 'SP' } })
        .expect(201);
    }
    const third = await app
      .as(a)
      .post('/api/saved-filters')
      .send({ name: 'Third', filters: {} })
      .expect(409);
    expect(third.body).toEqual({ code: 'SAVED_FILTER_LIMIT_REACHED', context: { limit: 2 } });
  });

  it('BR-002-02 / TS-16: B’s filters never appear in A’s list or total', async () => {
    expect(await listOf(a)).toEqual({ names: ['Natal', 'Recife'], total: 2 });
    expect(await listOf(b)).toEqual({ names: ['Natal', 'Recife'], total: 2 });
    const aIds = (
      (await app.as(a).get('/api/saved-filters').expect(200)).body as { items: { _id: string }[] }
    ).items.map((item) => item._id);
    expect(aIds).not.toContain(bFilterId);
  });

  it('BR-002-12 / TS-17: A deleting B’s filter answers exactly like a random or malformed id', async () => {
    const foreign = await answerOf(app.as(a).delete(`/api/saved-filters/${bFilterId}`));

    expect(foreign).toEqual(await answerOf(app.as(a).delete(`/api/saved-filters/${RANDOM_ID}`)));
    expect(foreign).toEqual({
      status: 404,
      body: { code: 'SAVED_FILTER_NOT_FOUND', context: {} },
    });
    expect(await answerOf(app.as(a).delete('/api/saved-filters/not-an-id'))).toEqual(foreign);
    expect((await listOf(b)).total).toBe(2);
  });

  it('BR-002-11: an account id in the body, query or a header is refused or ignored', async () => {
    const as = app.as(a);
    for (const planted of [{ userId: b.id }, { ownerId: b.id }]) {
      const refused = await as
        .post('/api/saved-filters')
        .send({ name: 'Planted', filters: {}, ...planted })
        .expect(400);
      expect(refused.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    }
    await as.get(`/api/saved-filters?userId=${b.id}`).expect(400);
    const viaHeader = await as.get('/api/saved-filters').set('X-User-Id', b.id).expect(200);
    expect((viaHeader.body as { total: number }).total).toBe(2);
    expect((await listOf(b)).names).toEqual(['Natal', 'Recife']);
  });
  it('#5: a filter holding every SPEC-005 field is B’s alone: A never reads it, and cannot delete it', async () => {
    // B's limit is 2: free a slot first (the earlier tests are done with Recife).
    await app.as(b).delete(`/api/saved-filters/${bFilterId}`).expect(204);
    const created = await app
      .as(b)
      .post('/api/saved-filters')
      .send({
        name: 'Tudo',
        filters: {
          state: 'SP',
          city: ['Campinas'],
          propertyType: ['Casa'],
          modality: ['SFI_AUCTION'],
          paymentMethods: ['FGTS'],
          occupancy: 'OCCUPIED',
          minDiscount: '40',
          sort: 'price_desc',
        },
      })
      .expect(201);
    const id = (created.body as { _id: string })._id;

    expect((await listOf(a)).names).not.toContain('Tudo');
    expect(await answerOf(app.as(a).delete(`/api/saved-filters/${id}`))).toEqual({
      status: 404,
      body: { code: 'SAVED_FILTER_NOT_FOUND', context: {} },
    });
    const own = (await app.as(b).get('/api/saved-filters').expect(200)).body as {
      items: { name: string; filters: Record<string, unknown> }[];
    };
    expect(own.items.find((item) => item.name === 'Tudo')?.filters).toMatchObject({
      propertyType: ['Casa'],
      minDiscount: '40.00',
      sort: 'price_desc',
    });
  });

  it('BR-007-11 / AR-14: A renaming B’s filter answers exactly like a random id, and B’s name stays', async () => {
    const bTudo = (await app.as(b).get('/api/saved-filters').expect(200)).body as {
      items: { _id: string; name: string }[];
    };
    const bId = bTudo.items.find((item) => item.name === 'Tudo')?._id ?? '';
    expect(bId).not.toBe('');

    const foreign = await answerOf(
      app.as(a).patch(`/api/saved-filters/${bId}`).send({ name: 'Sequestrado' }),
    );

    expect(foreign).toEqual(
      await answerOf(
        app.as(a).patch(`/api/saved-filters/${RANDOM_ID}`).send({ name: 'Sequestrado' }),
      ),
    );
    expect(foreign).toEqual({ status: 404, body: { code: 'SAVED_FILTER_NOT_FOUND', context: {} } });
    expect(
      await answerOf(app.as(a).patch('/api/saved-filters/not-an-id').send({ name: 'x' })),
    ).toEqual(foreign);
    // Even a name B already holds does not make it a 409 for A: nothing of B's is visible to A.
    expect(
      await answerOf(app.as(a).patch(`/api/saved-filters/${bId}`).send({ name: 'Natal' })),
    ).toEqual(foreign);
    expect((await listOf(b)).names).toEqual(['Natal', 'Tudo']);
  });

  it('BR-007-09: B’s names never make A’s rename a duplicate', async () => {
    const aList = (await app.as(a).get('/api/saved-filters').expect(200)).body as {
      items: { _id: string; name: string }[];
    };
    const aRecife = aList.items.find((item) => item.name === 'Recife')?._id ?? '';

    // 'Tudo' exists only for B.
    const renamed = await app
      .as(a)
      .patch(`/api/saved-filters/${aRecife}`)
      .send({ name: 'tudo ' })
      .expect(200);

    expect((renamed.body as { name: string }).name).toBe('tudo');
    expect((await listOf(a)).names).toEqual(['Natal', 'tudo']);
    expect((await listOf(b)).names).toEqual(['Natal', 'Tudo']);
  });

  it('BR-007-11: a rename without a signed-in account is 401, and changes nothing', async () => {
    const response = await request(app.harness.app.getHttpServer())
      .patch(`/api/saved-filters/${RANDOM_ID}`)
      .send({ name: 'x' })
      .expect(401);

    expect(response.body).toMatchObject({ code: 'UNAUTHENTICATED' });
    expect((await listOf(b)).names).toEqual(['Natal', 'Tudo']);
  });
});
