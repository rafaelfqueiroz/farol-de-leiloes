// SPEC-002 BR-002-02 / SPEC-008 BR-008-33 / TS-13: the rows of the account e-mails are the account's
// own data. Two accounts through the real API: each export holds only its own attempts, an account
// id planted in the request changes nothing, and the purge of one closed account removes its rows
// and none of the other's (SPEC-010 BR-010-08, BR-010-15).
import { afterAll, beforeAll, expect, it } from 'vitest';
import { MINUTE } from '../fakes/fake-clock.js';
import {
  createRightsApp,
  nextOrigin,
  oid,
  PASSWORD,
  type RightsApp,
} from '../support/privacy-rights-app.js';
import { useTestDatabase } from '../support/test-database.js';
import type { TestAccount } from './support/isolation-app.js';
import { isolationSpecFor } from './support/isolation-spec.js';

interface ExportedLogs {
  notificationLogs: { items: { eventType: string; recipient: string }[] };
}

isolationSpecFor('NotificationLog', () => {
  const db = useTestDatabase();
  let app: RightsApp;
  let a: TestAccount;
  let b: TestAccount;

  const exported = async (who: TestAccount, query = '') =>
    (
      (await app.as(who).get(`/api/privacy/my-data${query}`).expect(200)).body as ExportedLogs
    ).notificationLogs.items
      .map((item) => `${item.eventType} ${item.recipient}`)
      .sort();
  const rowsOf = (who: TestAccount) =>
    app.collection('notificationlogs').countDocuments({ userId: oid(who.id) });

  beforeAll(async () => {
    app = await createRightsApp(db);
    // Registering sends, and records, a confirmation e-mail to each.
    [a, b] = await app.signUpAll('a', 'b');
    for (const who of [a, b, b]) {
      await app.as(who).post('/api/auth/reset-password-request').send({ email: who.email });
      await app.authService.flushDeliveries();
      app.harness.clock.advance(2 * MINUTE); // the wait between two recovery e-mails of one account
    }
  });

  afterAll(async () => {
    await app.close();
  });

  it('BR-010-08 / TS-16: each export holds only the account’s own e-mail attempts', async () => {
    const ofA = [`EMAIL_CONFIRMATION ${a.email}`, `PASSWORD_RECOVERY ${a.email}`];

    expect(await exported(a)).toEqual(ofA);
    expect(await exported(a, `?userId=${b.id}`)).toEqual(ofA);
    expect(await exported(b)).toEqual([
      `EMAIL_CONFIRMATION ${b.email}`,
      `PASSWORD_RECOVERY ${b.email}`,
      `PASSWORD_RECOVERY ${b.email}`,
    ]);
  });

  it('BR-010-15: the purge of a closed account removes its rows and no other account’s', async () => {
    await app
      .as(a)
      .post('/api/privacy/delete-account')
      .set('X-Forwarded-For', nextOrigin())
      .send({ password: PASSWORD, confirm: true })
      .expect(200);
    expect(await rowsOf(a)).toBe(2);

    expect(await app.purgeJob.purgeAccount(a.id)).toBe('purged');

    expect(await rowsOf(a)).toBe(0);
    expect(await rowsOf(b)).toBe(3);
    expect(await app.scan([a.email])).toEqual([]);
  });
});
