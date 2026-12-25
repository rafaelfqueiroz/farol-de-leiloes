// Integration (SPEC-008 part F, AR-04, #8): DIGEST_ENABLED off, its default. In a file of its own:
// the configuration of an app stays in the process's environment, so no app of this file may have
// switched it on.
import { describe, expect, it, vi, afterAll, beforeAll } from 'vitest';
import { ImportRunService } from '../../src/auctions/import-runs/import-run.service.js';
import { FavoritesJobReader } from '../../src/favorites/favorites-job-reader.service.js';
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

  it('reads, claims, writes and sends nothing', async () => {
    await app.reset(morningOf(16));
    await app.property('F1');
    const ana = await app.account();
    await app.favorite(ana, 'F1', morningOf(14));
    await app.priceDrop('F1', updateOf(16));
    await app.completedImport(16);
    const imports = app.harness.moduleRef.get(ImportRunService);
    const reads = [
      vi.spyOn(imports, 'lastCompletedUpdate'),
      vi.spyOn(imports, 'findOpen'),
      vi.spyOn(app.harness.moduleRef.get(FavoritesJobReader), 'pageAccountIdsByJob'),
    ];

    await app.tickAt(morningOf(16));

    for (const read of reads) expect(read).not.toHaveBeenCalled();
    expect(app.mailbox.digestEmails).toEqual([]);
    expect(await app.rows('digestruns')).toEqual([]);
    expect(await app.rows('digestdeliveries')).toEqual([]);
    expect(await app.rows('jobexecutions')).toEqual([]);
    vi.restoreAllMocks();
  });
});
