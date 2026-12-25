// SPEC-002 TS-13 / TS-15, BR-002-28, SPEC-008 part F, SPEC-010 BR-010-08, BR-010-15: the daily
// digest's rows are each account's own. Through the real API, job and export: A's message holds
// nothing of B's, A's export holds A's row alone, a purge removes A's row alone (also when it
// happens while A's digest is being sent), and no log line holds anything about either.
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { getModelToken } from '@nestjs/mongoose';
import { type Model, Types } from 'mongoose';
import { AuctionEntity } from '../../src/auctions/schemas/auction.schema.js';
import { TemporaryMailError } from '../../src/email/mailer.js';
import { DigestDeliveriesRepository } from '../../src/notifications/digest/digest-deliveries.repository.js';
import { DigestDeliveriesPersonalData } from '../../src/notifications/digest/digest-deliveries.personal-data.js';
import { DigestJob } from '../../src/notifications/digest/digest.job.js';
import { DigestModule } from '../../src/notifications/digest/digest.module.js';
import { captureAllLogOutput } from '../support/logger-spy.js';
import { AUTH_TEST_START } from '../support/auth-test-app.js';
import { createRightsApp, type RightsApp } from '../support/privacy-rights-app.js';
import { useTestDatabase } from '../support/test-database.js';
import type { TestAccount } from './support/isolation-app.js';
import { isolationSpecFor } from './support/isolation-spec.js';

const MARKERS = {
  nameA: 'Marcadora Alfa',
  nameB: 'Marcador Beta',
  filterA: 'filtro-marcador-alfa',
  filterB: 'filtro-marcador-beta',
};
// Long and unlike anything random (a token, a correlation id), so finding one means it leaked.
const CODE_A1 = '9990000000011';
const CODE_A2 = '9990000000012';
const CODE_A3 = '9990000000013';
const CODE_B1 = '8880000000021';
const CODE_B2 = '8880000000022';
const UPDATE = new Date('2099-01-16T09:40:00.000Z');
const MORNING = new Date('2099-01-16T10:00:00.000Z');

const auction = (code: string, state: string) => ({
  code,
  available: true,
  title: `Casa ${code}`,
  address: { state, city: 'CIDADE' },
  rounds: [],
  listSeenAt: AUTH_TEST_START,
  updatedAt: AUTH_TEST_START,
});

isolationSpecFor('DigestDeliveryEntity', () => {
  const db = useTestDatabase();
  let app: RightsApp;
  let a: TestAccount;
  let b: TestAccount;
  let logs: ReturnType<typeof captureAllLogOutput>;
  let logged = '';

  const job = () => app.harness.moduleRef.get(DigestJob);
  const sentTo = (account: TestAccount) =>
    app.harness.mailbox.digestEmails.filter((sent) => sent.email === account.email);
  const rowsOf = (account: TestAccount) =>
    app.collection('digestdeliveries').countDocuments({ userId: new Types.ObjectId(account.id) });

  beforeAll(async () => {
    app = await createRightsApp(
      db,
      {
        DIGEST_ENABLED: 'true',
        UNSUBSCRIBE_SECRET: 'fake-unsubscribe-key-of-32-bytes-or-more',
      },
      undefined,
      undefined,
      [DigestModule],
    );
    const auctions = app.harness.moduleRef.get<Model<unknown>>(getModelToken(AuctionEntity.name));
    await auctions.collection.insertMany([auction(CODE_A1, 'RN'), auction(CODE_B1, 'SP')]);
    a = await app.signUp('alfa', MARKERS.nameA);
    b = await app.signUp('beta', MARKERS.nameB);
    const follow = async (account: TestAccount, code: string, name: string, state: string) => {
      await app.as(account).post('/api/favorites').send({ code }).expect(201);
      const created = await app
        .as(account)
        .post('/api/saved-filters')
        .send({ name, filters: { state } })
        .expect(201);
      const { _id } = created.body as { _id: string };
      await app
        .as(account)
        .patch(`/api/saved-filters/${_id}/alerts`)
        .send({ enabled: true })
        .expect(200);
    };
    await follow(a, CODE_A1, MARKERS.filterA, 'RN');
    await follow(b, CODE_B1, MARKERS.filterB, 'SP');

    logs = captureAllLogOutput();
    await job().tick(); // the silent first run
    app.harness.clock.set(UPDATE);
    await auctions.collection.insertMany([auction(CODE_A2, 'RN'), auction(CODE_B2, 'SP')]);
    await app.collection('importruns').insertOne({
      brasiliaDate: '2099-01-16',
      startedAt: UPDATE,
      outcome: 'SUCCESS',
      updateCompletedAt: UPDATE,
    });
    app.harness.clock.set(MORNING);
    // One send refused, so the failure path logs too.
    app.harness.mailbox.digestFailures.push(new TemporaryMailError('MAIL_UNAVAILABLE'));
    await job().tick();
    app.harness.clock.set(new Date(MORNING.getTime() + 5 * 60_000));
    await job().tick();
    logged = logs.text();
    logs.restore();
    app.harness.clock.set(AUTH_TEST_START); // the signed-in tokens are of this instant
  });

  afterAll(async () => {
    await app.close();
  });

  it('AR-12: each message holds its own account’s properties and filter, and no other’s', () => {
    const [ofA, ...moreA] = sentTo(a);
    const [ofB, ...moreB] = sentTo(b);
    expect([moreA, moreB]).toEqual([[], []]);

    expect(ofA?.message.text).toContain(`/auction/${CODE_A2}`);
    expect(ofA?.message.text).toContain(MARKERS.filterA);
    for (const foreign of [CODE_B1, CODE_B2, MARKERS.filterB, MARKERS.nameB, b.email, b.id]) {
      expect(ofA?.message.text).not.toContain(foreign);
    }
    expect(ofB?.message.text).toContain(`/auction/${CODE_B2}`);
    for (const foreign of [CODE_A1, CODE_A2, MARKERS.filterA, MARKERS.nameA, a.email, a.id]) {
      expect(ofB?.message.text).not.toContain(foreign);
    }
  });

  it('BR-002-28, SC-15: no log line holds an address, a name, a filter, a code or an account id', () => {
    expect(logged).toContain('Digest attempt did not send');
    for (const value of [
      ...Object.values(MARKERS),
      a.email,
      b.email,
      a.id,
      b.id,
      CODE_A2,
      CODE_B2,
    ]) {
      expect(logged).not.toContain(value);
    }
  });

  it('SPEC-010 BR-010-08: the export holds the account’s own row, never the claim token', async () => {
    const provider = app.harness.moduleRef.get(DigestDeliveriesPersonalData);
    const mine = (await app.as(a).get('/api/privacy/my-data').expect(200)).text;

    expect(mine).toContain('digestDeliveries');
    expect(mine).toContain('"outcome":"SENT"');
    expect(mine).not.toContain('claimToken');
    expect(mine).not.toContain(b.email);
    expect(provider.models).toEqual(['DigestDeliveryEntity']);
  });

  it('AR-12: settling one account’s pending row leaves the other’s as it was', async () => {
    const repository = app.harness.moduleRef.get(DigestDeliveriesRepository, { strict: false });
    const rows = app.collection('digestdeliveries');
    const retry = { state: 'RETRY', outcome: null, nextAttemptAt: MORNING };
    await rows.updateMany({}, { $set: retry });

    await repository.closePendingByJob(a.id, MORNING);

    const stateOf = async (account: TestAccount) =>
      (await rows.findOne({ userId: new Types.ObjectId(account.id) }))?.['state'];
    expect([await stateOf(a), await stateOf(b)]).toEqual(['DONE', 'RETRY']);
  });

  it('SPEC-010 BR-010-15: the purge deletes that account’s row only, once', async () => {
    const provider = app.harness.moduleRef.get(DigestDeliveriesPersonalData);

    await expect(provider.purge(b.id)).resolves.toEqual({ deleted: 1 });
    await expect(provider.purge(b.id)).resolves.toEqual({ deleted: 0 });

    expect([await rowsOf(a), await rowsOf(b)]).toEqual([1, 0]);
  });

  it('a purge while the digest is being sent is not undone by its commit', async () => {
    const provider = app.harness.moduleRef.get(DigestDeliveriesPersonalData);
    const { mailbox, clock } = app.harness;
    const next = new Date('2099-01-17T09:40:00.000Z');
    clock.set(next);
    const auctions = app.harness.moduleRef.get<Model<unknown>>(getModelToken(AuctionEntity.name));
    await auctions.collection.insertOne(auction(CODE_A3, 'RN'));
    await app.collection('importruns').insertOne({
      brasiliaDate: '2099-01-17',
      startedAt: next,
      outcome: 'SUCCESS',
      updateCompletedAt: next,
    });
    const send = mailbox.sendDigestEmail.bind(mailbox);
    const spy = vi.spyOn(mailbox, 'sendDigestEmail').mockImplementationOnce(async (...args) => {
      await provider.purge(a.id);
      return send(...args);
    });

    clock.set(new Date('2099-01-17T10:00:00.000Z'));
    await job().tick();

    expect(spy).toHaveBeenCalledTimes(1);
    expect(await rowsOf(a)).toBe(0);
    spy.mockRestore();
  });
});
