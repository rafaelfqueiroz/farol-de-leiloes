// SPEC-009 BR-009-22, SPEC-010 BR-010-14 (TS-13, TS-17): closing an account on its holder's request is
// an admin action on ONE account. `users`, `accountStatusEvents` and `accountStatusReasons` are
// `account`/`internal` collections the isolation gate already names; this proves, with two ordinary
// accounts and an admin through the real API, that the new route touches nothing but the account it
// names: an ordinary account (even one that names its own id or another's) cannot reach it, a closure
// leaves another account's record, exports and history exactly as they were, and the entry it writes
// is for the account closed only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AdminAccountsModule } from '../../src/admin-accounts/admin-accounts.module.js';
import { createRightsApp, oid, type RightsApp } from '../support/privacy-rights-app.js';
import { useTestDatabase } from '../support/test-database.js';
import type { TestAccount } from './support/isolation-app.js';

describe('BR-009-22 / TS-13: closing an account on request touches that account only', () => {
  const db = useTestDatabase();
  let app: RightsApp;
  let boss: TestAccount;
  let target: TestAccount;
  let bystander: TestAccount;

  const user = (id: string) => app.collection('users').findOne({ _id: oid(id) });
  const eventsOf = (id: string) =>
    app
      .collection('accountStatusEvents')
      .find({ userId: oid(id) })
      .toArray();
  const close = (by: TestAccount, id: string, email: string) =>
    app
      .as(by)
      .post(`/api/admin/accounts/${id}/close`)
      .send({ reason: 'Pedido por e-mail', confirmEmail: email });

  beforeAll(async () => {
    app = await createRightsApp(db, {}, undefined, undefined, [AdminAccountsModule]);
    boss = await app.signUp('chefe', 'Admin Ficticio');
    await app.makeAdmin(boss);
    target = await app.signUp('alvo', 'Pessoa Alvo');
    bystander = await app.signUp('vizinha', 'Pessoa Vizinha');
    await app.as(bystander).post('/api/privacy/exports').expect(202);
    await app
      .as(boss)
      .post(`/api/admin/accounts/${target.id}/deactivate`)
      .send({ reason: 'Motivo ficticio' })
      .expect(200);
  });

  afterAll(async () => {
    await app.close();
  });

  it('an ordinary account cannot close another one, nor its own: 403 FORBIDDEN, nothing changes', async () => {
    const before = [await user(target.id), await user(bystander.id)];

    for (const [by, id, email] of [
      [bystander, target.id, target.email],
      [bystander, bystander.id, bystander.email],
    ] as const) {
      const res = await close(by, id, email);
      expect([res.status, res.body]).toEqual([403, { code: 'FORBIDDEN', context: {} }]);
    }

    expect([await user(target.id), await user(bystander.id)]).toEqual(before);
    expect(await eventsOf(bystander.id)).toEqual([]);
  });

  it('a visitor cannot close anything: 401', async () => {
    const res = await app
      .as({ ...target, token: 'invalid' })
      .post(`/api/admin/accounts/${target.id}/close`)
      .send({ reason: 'Pedido por e-mail', confirmEmail: target.email });

    expect(res.status).toBe(401);
    expect((await user(target.id))?.['status']).toBe('deactivated');
  });

  it('an admin’s closure leaves another account’s record, exports and history as they were', async () => {
    const before = await user(bystander.id);
    const exportsBefore = await app
      .collection('dataExports')
      .find({ userId: oid(bystander.id) })
      .toArray();
    expect(exportsBefore).toHaveLength(1); // the check is not vacuous

    await close(boss, target.id, target.email).expect(200);

    expect(await user(bystander.id)).toEqual(before);
    expect(
      await app
        .collection('dataExports')
        .find({ userId: oid(bystander.id) })
        .toArray(),
    ).toEqual(exportsBefore);
    expect(await eventsOf(bystander.id)).toEqual([]);
    expect(
      await app
        .collection('accountStatusReasons')
        .find({ userId: oid(bystander.id) })
        .toArray(),
    ).toEqual([]);
  });

  it('the entry written is for the closed account only, naming the admin', async () => {
    const entries = await eventsOf(target.id);

    expect(entries.map((e) => [e['action'], String(e['adminUserId'])])).toEqual([
      ['deactivated', boss.id],
      ['closed', boss.id],
    ]);
  });

  it('the address of the other account is not accepted for this one: the typed e-mail must be the closed account’s', async () => {
    const other = await app.signUp('alvo-dois', 'Pessoa Dois');
    await app
      .as(boss)
      .post(`/api/admin/accounts/${other.id}/deactivate`)
      .send({ reason: 'Motivo ficticio' })
      .expect(200);

    const res = await close(boss, other.id, bystander.email);

    expect([res.status, res.body]).toEqual([400, { code: 'ACCOUNT_EMAIL_MISMATCH', context: {} }]);
    expect((await user(other.id))?.['status']).toBe('deactivated');
  });
});
