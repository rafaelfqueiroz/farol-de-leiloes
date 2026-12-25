// Integration (SPEC-008 part F, AR-04, #8): DIGEST_ENABLED off, its default. The one thing done is a
// write to the job's own run records: the note that the switch was seen off, and the clearing of the
// paging cursor of an unfinished run. Nothing is read and no other collection is written, as the
// database's own profiler shows. In a file of its own: the configuration of an app stays in the
// process's environment, so no app of this file may have switched it on.
import { getConnectionToken } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDigestApp, type DigestApp, morningOf, updateOf } from '../support/digest-app.js';
import { useTestDatabase } from '../support/test-database.js';

describe('the daily digest switched off (integration)', () => {
  const db = useTestDatabase();
  let app: DigestApp;

  beforeAll(async () => {
    app = await createDigestApp(db, { DIGEST_ENABLED: 'false' });
  });
  afterAll(async () => {
    await app.close();
  });

  it('notes it is off and clears the cursor, reads no account data and sends nothing', async () => {
    await app.reset(morningOf(16));
    await app.property('F1');
    const ana = await app.account();
    await app.favorite(ana, 'F1', morningOf(14));
    await app.priceDrop('F1', updateOf(16));
    await app.completedImport(16);
    const unfinished = {
      day: '2099-01-15',
      kind: 'SEND',
      upTo: updateOf(15),
      startedAt: morningOf(15),
      finishedAt: null,
      lastAccountId: ana.id,
    };
    await app.collection('digestruns').insertOne({ ...unfinished });
    const database = app.harness.moduleRef.get<Connection>(getConnectionToken()).db;
    if (!database) throw new Error('connection has no db');

    await database.command({ profile: 2 });
    await app.tickAt(morningOf(16));
    await app.tickAt(morningOf(17));
    await database.command({ profile: 0 });

    const operations = await database
      .collection('system.profile')
      .find({ ns: { $not: /system\.profile$/ }, 'command.profile': { $exists: false } })
      .toArray();
    // Updates of the run records and nothing else. Not counted: the profiler may leave out one
    // statement of a bulk write; the rows below show that both were made.
    expect([...new Set(operations.map((done) => `${done['op']} ${done['ns']}`))]).toEqual([
      `update ${database.databaseName}.digestruns`,
    ]);
    expect(app.mailbox.digestEmails).toEqual([]);
    expect(await app.rows('digestruns', { kind: 'OFF' }, { _id: 0, __v: 0 })).toEqual([
      { day: 'switch', kind: 'OFF', upTo: morningOf(16), startedAt: morningOf(16) },
    ]);
    expect(await app.rows('digestruns', { kind: 'SEND' })).toMatchObject([
      { finishedAt: null, lastAccountId: null },
    ]);
    expect(await app.rows('digestdeliveries')).toEqual([]);
    expect(await app.rows('jobexecutions')).toEqual([]);
  });
});
