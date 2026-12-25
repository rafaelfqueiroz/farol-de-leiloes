// Integration (SPEC-008 part F, AR-04, #8): DIGEST_ENABLED off, its default. The one thing done is a
// note that the switch was seen off, with no account data; nothing else is read or written, as the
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

  it('writes one note that it is off, reads no account data and sends nothing', async () => {
    await app.reset(morningOf(16));
    await app.property('F1');
    const ana = await app.account();
    await app.favorite(ana, 'F1', morningOf(14));
    await app.priceDrop('F1', updateOf(16));
    await app.completedImport(16);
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
    expect(operations.map((done) => [done['op'], done['ns']])).toEqual([
      ['update', `${database.databaseName}.digestruns`],
    ]);
    expect(app.mailbox.digestEmails).toEqual([]);
    expect(await app.rows('digestruns', {}, { _id: 0, __v: 0 })).toEqual([
      { day: 'switch', kind: 'OFF', upTo: morningOf(16), startedAt: morningOf(16) },
    ]);
    expect(await app.rows('digestdeliveries')).toEqual([]);
    expect(await app.rows('jobexecutions')).toEqual([]);
  });
});
