// SPEC-011, SPEC-010 BR-010-08, BR-010-10, BR-010-15, BR-010-16 / SC-27 (TS-08): what the export says of
// an account's offices, and what the purge of closed members leaves behind, through the real API and
// the real purge job on MongoDB. Offices are changed below the API: production keeps them closed.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OfficeOwnershipService } from '../../src/offices/office-ownership.service.js';
import { OfficesModule } from '../../src/offices/offices.module.js';
import { OfficesService } from '../../src/offices/offices.service.js';
import { PersonalDataRegistry } from '../../src/privacy/registry/personal-data-registry.js';
import { anAccessContext } from '../fakes/fake-access-sources.js';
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
  let service: OfficesService;

  beforeAll(async () => {
    app = await createRightsApp(db, {}, undefined, undefined, [OfficesModule]);
    offices = await officeFixtures(app.harness.moduleRef);
    service = app.get(OfficesService);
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
  /** The owner's context, as the real source would build it once offices are open. */
  const ownerOf = (who: TestAccount, officeId: string) =>
    anAccessContext(who.id, {
      memberships: [{ officeId, role: 'owner' }],
      officePlans: { [officeId]: { advisorPlanActive: true, readOnly: false, entitlements: [] } },
    });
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
          lastOwnershipRequestEmailAt: null,
        },
        {
          officeName: 'Verde Assessoria',
          role: 'owner',
          periods: [{ joinedAt: FEB.toISOString(), endedAt: null }],
          lastOwnershipRequestEmailAt: null,
        },
      ],
    });
    expect(JSON.stringify(section)).not.toContain('Ana');
  });

  it('a former member’s "my data" has the office’s name of today, not the one it had when they left', async () => {
    const [ana, bia] = [await app.signUp('nina', 'Nina Titular'), await app.signUp('beto')];
    const officeId = await offices.create('Nome de Antes', ana, JAN);
    const { id } = await offices.join(officeId, bia, { at: JAN });
    await service.removeMember(await ownerOf(ana, officeId), id);
    const removedAt = app.harness.clock.now().toISOString();
    app.harness.clock.advance(MINUTE);
    await service.rename(await ownerOf(ana, officeId), 'Nome de Hoje');

    const { body } = await app.as(bia).get('/api/privacy/my-data').expect(200);
    const section = (body as { officeMemberships: unknown }).officeMemberships;

    // Not who ended it: that is a colleague (BR-010-10).
    expect(section).toEqual({
      items: [
        {
          officeName: 'Nome de Hoje',
          role: 'member',
          periods: [{ joinedAt: JAN.toISOString(), endedAt: removedAt }],
          lastOwnershipRequestEmailAt: null,
        },
      ],
    });
  });

  it('BR-010-08, BR-010-16: removed, returned and closed: the export has both stays, and the purge keeps what the row says of them', async () => {
    const [ana, bia] = [await app.signUp('rita', 'Rita Titular'), await app.signUp('davi')];
    const officeId = await offices.create('Cinza Assessoria', ana, JAN);
    const { id } = await offices.join(officeId, bia, { at: JAN });
    await service.removeMember(await ownerOf(ana, officeId), id);
    const removedAt = app.harness.clock.now();
    app.harness.clock.advance(MINUTE);
    const backAt = app.harness.clock.now();
    await offices.join(officeId, bia, { at: backAt });

    const { body } = await app.as(bia).get('/api/privacy/my-data').expect(200);
    expect((body as { officeMemberships: unknown }).officeMemberships).toEqual({
      items: [
        {
          officeName: 'Cinza Assessoria',
          role: 'member',
          periods: [
            { joinedAt: JAN.toISOString(), endedAt: removedAt.toISOString() },
            { joinedAt: backAt.toISOString(), endedAt: null },
          ],
          lastOwnershipRequestEmailAt: null,
        },
      ],
    });

    const closedAt = app.harness.clock.now();
    await close(bia);
    app.harness.clock.advance(MINUTE);
    await app.purgeJob.run();
    const [owner, erased] = await rowsOf(officeId);
    expect(erased).toMatchObject({ _id: oid(id), userId: null, status: 'ended' });
    expect(erased?.['periods']).toEqual([
      { joinedAt: JAN, endedAt: removedAt, endedBy: owner?.['_id'], endedHow: 'removed' },
      { joinedAt: backAt, endedAt: closedAt, endedHow: 'account_closed' },
    ]);
    expect(owner).toMatchObject({ userId: oid(ana.id), status: 'active' });
  });

  it('BR-011-39, BR-010-16: when they were asked to take the office over: in their own export, and erased with them; the change of owner stays, by membership', async () => {
    const [ana, bia, caio] = [
      await app.signUp('vera', 'Vera Unica Titular'),
      await app.signUp('luis'),
      await app.signUp('igor'),
    ];
    const officeId = await offices.create('Ocre Assessoria', ana, JAN);
    const { id } = await offices.join(officeId, bia, { at: JAN });
    const { id: third } = await offices.join(officeId, caio, { at: JAN });
    const ownership = app.get(OfficeOwnershipService);
    const memberOf = (who: TestAccount) =>
      anAccessContext(who.id, {
        memberships: [{ officeId, role: 'member' }],
        officePlans: { [officeId]: { advisorPlanActive: true, readOnly: false, entitlements: [] } },
      });
    const at = app.harness.clock.now();
    await ownership.request(await ownerOf(ana, officeId), id);
    await ownership.accept(await memberOf(bia));
    await ownership.request(await ownerOf(bia, officeId), third);
    const sectionOf = async (who: TestAccount) => {
      const { body } = await app.as(who).get('/api/privacy/my-data').expect(200);
      return (body as { officeMemberships: { items: unknown[] } }).officeMemberships;
    };

    // BR-010-10: nothing says who asked, or that a colleague passed the office on.
    expect(await sectionOf(bia)).toEqual({
      items: [
        {
          officeName: 'Ocre Assessoria',
          role: 'owner',
          periods: [{ joinedAt: JAN.toISOString(), endedAt: null }],
          lastOwnershipRequestEmailAt: at.toISOString(),
        },
      ],
    });
    expect(await sectionOf(ana)).toMatchObject({ items: [{ lastOwnershipRequestEmailAt: null }] });

    await close(ana);
    await close(caio);
    await app.purgeJob.run();

    const [first, , last] = await rowsOf(officeId);
    expect(last).toMatchObject({ _id: oid(third), userId: null, status: 'ended' });
    expect(last).not.toHaveProperty('ownerRequestEmailAt');
    const office = await app.collection('offices').findOne({ _id: oid(officeId) });
    expect(office).toMatchObject({
      ownerChanges: [{ from: first?.['_id'], to: oid(id), by: first?.['_id'], at }],
    });
    expect(office).not.toHaveProperty('ownerRequest');
    expect(JSON.stringify(office)).not.toContain(ana.id);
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
    // One left before closing; the other's membership ends with the account (BR-010-14).
    await offices.end(bia, FEB);
    const before = await rowsOf(officeId);
    const closedAt = app.harness.clock.now();
    await close(bia);
    await close(caio);

    app.harness.clock.advance(MINUTE);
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
      { joinedAt: JAN, endedAt: closedAt, endedHow: 'account_closed' },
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
