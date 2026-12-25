// Integration (SPEC-008 BR-008-17, BR-008-22, BR-008-25, #8): the reads the digest job makes of the
// import's data, against a real MongoDB: the completed daily updates, the change entries of a window
// and the properties gone from the list for 6 months. The last is held equal to the pure rule
// (notifications/domain/digest-memory.ts) over every stored shape.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getModelToken } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import { AuctionsModule } from '../../src/auctions/auctions.module.js';
import { AuctionsService } from '../../src/auctions/auctions.service.js';
import { PropertyChangeService } from '../../src/auctions/changes/property-change.service.js';
import { PropertyChangeEntity } from '../../src/auctions/changes/property-change.schema.js';
import { ImportRunEntity } from '../../src/auctions/import-runs/import-run.schema.js';
import { ImportRunService } from '../../src/auctions/import-runs/import-run.service.js';
import { AuctionEntity } from '../../src/auctions/schemas/auction.schema.js';
import { forgottenBefore, isForgettable } from '../../src/notifications/domain/digest-memory.js';
import { createAuthTestApp, type AuthTestApp } from '../support/auth-test-app.js';
import { useTestDatabase } from '../support/test-database.js';

const iso = (text: string) => new Date(text);

describe('the digest’s reads of the import data (integration)', () => {
  const db = useTestDatabase();
  let harness: AuthTestApp;
  const model = <T>(name: string) => harness.moduleRef.get<Model<T>>(getModelToken(name));

  beforeAll(async () => {
    harness = await createAuthTestApp(db, [AuctionsModule], {
      IMPORT_ENABLED: 'false',
      SCRAPER_ENABLED: 'false',
    });
  });
  afterAll(async () => {
    await harness.app.close();
  });

  describe('the completed daily updates', () => {
    const runs = () => model(ImportRunEntity.name).collection;
    const service = () => harness.moduleRef.get(ImportRunService);
    const run = (brasiliaDate: string, outcome: string, updateCompletedAt: Date | null) => ({
      _id: new Types.ObjectId(),
      brasiliaDate,
      outcome,
      updateCompletedAt,
      startedAt: iso(`${brasiliaDate}T09:00:00.000Z`),
    });
    const first = run('2099-03-07', 'SUCCESS', iso('2099-03-07T09:40:00.000Z'));
    const second = run('2099-03-09', 'SUCCESS', iso('2099-03-09T09:40:00.000Z'));

    beforeAll(async () => {
      await runs().insertMany([
        first,
        run('2099-03-08', 'NO_UPDATE', null),
        second,
        run('2099-03-10', 'FAILED', null),
        run('2099-03-11', 'SUCCESS', null), // applied, not completed yet
      ]);
    });

    it('answers the newest one with its run id and data date, or null', async () => {
      await expect(service().lastCompletedUpdate()).resolves.toEqual({
        importRunId: second._id.toHexString(),
        brasiliaDate: '2099-03-09',
        completedAt: second.updateCompletedAt,
      });
    });
  });

  describe('the change entries of a window', () => {
    const changes = () => harness.moduleRef.get(PropertyChangeService);
    const at = (minute: number) => new Date(Date.UTC(2099, 2, 9, 9, minute));

    beforeAll(async () => {
      await model(PropertyChangeEntity.name).collection.insertMany(
        [1, 2, 3, 4].map((minute) => ({
          propertyCode: `C${minute}`,
          importRunId: new Types.ObjectId(),
          source: 'LIST',
          type: minute === 3 ? 'PRICE_RAISED' : 'PRICE_DROPPED',
          relevant: minute !== 3,
          field: 'currentMinimumPrice',
          oldValue: '2.00',
          newValue: '1.00',
          createdAt: at(minute),
        })),
      );
    });

    it('answers every entry, the history-only ones too, after the first instant and up to the last', async () => {
      const found = await changes().findAllBetweenByJob(at(1), at(3), 10);

      expect(found?.map((entry) => entry.propertyCode)).toEqual(['C2', 'C3']);
    });

    it('answers null when there are more than the limit', async () => {
      await expect(changes().findAllBetweenByJob(at(0), at(4), 3)).resolves.toBeNull();
      await expect(changes().findAllBetweenByJob(at(0), at(4), 4)).resolves.toHaveLength(4);
    });
  });

  describe('BR-008-17: the properties gone from the list for 6 months', () => {
    const auctions = () => model(AuctionEntity.name).collection;
    const upTo = iso('2099-09-15T09:40:00.000Z');
    const cutoff = forgottenBefore(upTo);
    const rows = [
      { code: 'GONE', available: false, listSeenAt: new Date(cutoff.getTime() - 1) },
      { code: 'EDGE', available: false, listSeenAt: cutoff },
      { code: 'RECENT', available: false, listSeenAt: new Date(cutoff.getTime() + 1) },
      { code: 'LISTED', available: true, listSeenAt: iso('2000-01-01T00:00:00.000Z') },
      { code: 'UNRECORDED', available: false },
      { code: 'NULL', available: false, listSeenAt: null },
    ];

    beforeEach(async () => {
      await auctions().deleteMany({});
      await auctions().insertMany(rows.map((row) => ({ ...row })));
    });

    const goneAmong = (codes: string[]) =>
      harness.moduleRef.get(AuctionsService).findCodesGoneSinceByJob(cutoff, codes);

    it('answers exactly the codes the rule forgets', async () => {
      const found = await goneAmong(rows.map((row) => row.code));

      expect(found).toEqual(['GONE']);
      expect(found).toEqual(rows.filter((row) => isForgettable(row, upTo)).map((row) => row.code));
    });

    it('AR-35: asks only about the codes given, however many they are', async () => {
      await auctions().insertOne({
        code: 'OTHER',
        available: false,
        listSeenAt: rows[0]?.listSeenAt,
      });

      await expect(goneAmong(['GONE'])).resolves.toEqual(['GONE']);
      await expect(goneAmong([])).resolves.toEqual([]);
      // More than one query's worth, one gone property at each end, a code listed twice once.
      const many = Array.from({ length: 1200 }, (_, index) => `NONE${index}`);
      const found = await goneAmong(['OTHER', ...many, 'GONE', 'OTHER']);
      expect(found.sort()).toEqual(['GONE', 'OTHER']);
    });
  });
});
