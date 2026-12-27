// SPEC-011, SPEC-010 BR-010-08, BR-010-10, BR-010-15, BR-010-16 / SC-27 (TS-08): what the export says of
// an account's offices, and what the purge of closed members leaves behind, through the real API and
// the real purge job on MongoDB. Offices are read below the API: production keeps them closed.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OfficesModule } from '../../src/offices/offices.module.js';
import { PersonalDataRegistry } from '../../src/privacy/registry/personal-data-registry.js';
import { MINUTE } from '../fakes/fake-clock.js';
import { type OfficeFixtures, officeFixtures } from '../support/offices-app.js';
import {
  createRightsApp,
  nextOrigin,
  oid,
  PASSWORD,
  type RightsApp,
} from '../support/privacy-rights-app.js';
import type { TestAccount } from '../isolation/support/isolation-app.js';
import { useTestDatabase } from '../support/test-database.js';

const JAN = new Date('2099-01-10T12:00:00.000Z');
const FEB = new Date('2099-01-12T12:00:00.000Z');

describe('SPEC-011: office memberships in the export and the purge', () => {
  const db = useTestDatabase();
  let app: RightsApp;
  let offices: OfficeFixtures;

  beforeAll(async () => {
    app = await createRightsApp(db, {}, undefined, undefined, [OfficesModule]);
    offices = await officeFixtures(app.harness.moduleRef);
  });

  afterAll(async () => {
    await app.close();
  });

  const close = (who: TestAccount) =>
    app
      .as(who)
      .post('/api/privacy/delete-account')
      .set('X-Forwarded-For', nextOrigin())
      .send({ password: PASSWORD, confirm: true })
      .expect(200);
  const rowsOf = (officeId: string) =>
    offices.memberships
      .find({ ownerId: oid(officeId) })
      .sort({ _id: 1 })
      .toArray();

  it('BR-010-08, BR-010-10: "my data" has the person’s own memberships and nothing of a colleague', async () => {
    const [ana, bia] = [await app.signUp('ana', 'Ana Titular'), await app.signUp('bia')];
    const first = await offices.create('Azul Assessoria', ana, JAN);
    await offices.join(first, bia, { at: JAN });
    await offices.end(bia, FEB);
    await offices.create('Verde Assessoria', bia, FEB);

    const { body } = await app.as(bia).get('/api/privacy/my-data').expect(200);
    const section = (body as { officeMemberships: unknown }).officeMemberships;

    expect(section).toEqual({
      items: [
        {
          officeName: 'Azul Assessoria',
          role: 'member',
          periods: [{ joinedAt: JAN.toISOString(), endedAt: FEB.toISOString() }],
        },
        {
          officeName: 'Verde Assessoria',
          role: 'owner',
          periods: [{ joinedAt: FEB.toISOString(), endedAt: null }],
        },
      ],
    });
    expect(JSON.stringify(section)).not.toContain('Ana');
  });

  it('BR-010-16: two erased members of one office leave two rows of nobody, and the office', async () => {
    const [ana, bia, caio] = [
      await app.signUp('olga'),
      await app.signUp('bruno', 'Bruno Unico Quimera'),
      await app.signUp('caio', 'Caio Unico Fantasma'),
    ];
    const officeId = await offices.create('Lilás Assessoria', ana, JAN);
    await offices.join(officeId, bia, { at: JAN });
    await offices.join(officeId, caio, { at: JAN });
    // One left before closing; the other is still active when the account is erased, because no
    // closure hook ends memberships yet.
    await offices.end(bia, FEB);
    const before = await rowsOf(officeId);
    await close(bia);
    await close(caio);

    app.harness.clock.advance(MINUTE);
    const purgedAt = app.harness.clock.now();
    await app.purgeJob.run();

    const after = await rowsOf(officeId);
    expect(after.map((row) => [row['userId'], row['status'], row['role']])).toEqual([
      [oid(ana.id), 'active', 'owner'],
      [null, 'ended', 'member'],
      [null, 'ended', 'member'],
    ]);
    // The ids and codes the office's records point at stay as they were (BR-011-07).
    expect(after.map((row) => [row['_id'], row['code']])).toEqual(
      before.map((row) => [row['_id'], row['code']]),
    );
    expect(after[1]?.['periods']).toEqual(before[1]?.['periods']);
    expect(after[2]?.['periods']).toEqual([
      { joinedAt: JAN, endedAt: purgedAt, endedHow: 'account_closed' },
    ]);
    expect(JSON.stringify(after)).not.toContain(bia.id);
    expect(JSON.stringify(after)).not.toContain(caio.id);
    expect(await app.collection('offices').countDocuments({ _id: oid(officeId) })).toBe(1);
  });

  it('BR-010-15: running it again changes nothing, and an account with no membership costs nothing', async () => {
    const [ana, bia] = [await app.signUp('ines'), await app.signUp('joao')];
    const officeId = await offices.create('Rosa Assessoria', ana, JAN);
    await offices.join(officeId, bia, { at: JAN });
    const registry = app.get(PersonalDataRegistry);

    expect(await registry.purge(bia.id)).toMatchObject({ officeMemberships: 1 });
    const once = await rowsOf(officeId);
    app.harness.clock.advance(MINUTE);
    expect(await registry.purge(bia.id)).toMatchObject({ officeMemberships: 0 });

    expect(await rowsOf(officeId)).toEqual(once);
    // Never an active membership of nobody.
    expect(await offices.memberships.countDocuments({ userId: null, status: 'active' })).toBe(0);
  });
});
