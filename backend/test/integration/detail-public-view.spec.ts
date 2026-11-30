// SPEC-004 BR-004-06, BR-004-11, BR-004-13..15: what the public API shows of a property once the
// daily import and the detail collection have both written it. The REAL orchestrator, list applier
// and detail pass on a real MongoDB (Testcontainers) under the production query setting (SC-10);
// Caixa, the clock and the pauses are fakes (TS-06, TS-07). Every expectation is worked out by
// hand. Regressions of the owner's review of PR #191.
//
// Calendar (Brasília): 2026-11-23 Monday ... 2026-11-27 Friday.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { toAuction } from '../../src/auctions/auction.mapper.js';
import { Decimal } from '../../src/common/money/money.js';
import { brasiliaInstant } from '../../src/auctions/domain/import-schedule.js';
import { AuctionResponseDto } from '../../src/auctions/dto/auction-response.dto.js';
import type { AuctionRecord } from '../../src/auctions/interfaces/auction.interface.js';
import { detailPage } from '../support/detail-pages.js';
import {
  csvList,
  entriesOf,
  HH,
  type ListedProperty,
  MODALITY,
  pageUrl,
  runDay,
  stored,
} from '../support/detail-run.js';
import { createImportHarness, type ImportHarness } from '../support/import-harness.js';
import { useTestDatabase } from '../support/test-database.js';

const MON = '2026-11-23';
const TUE = '2026-11-24';
const CODE = '0001';
const FIRST_DATE = '30/11/2026 - 10h00';
const SECOND_DATE = '09/12/2026 - 10h00';
/** Collect every active property again the next day. */
const DAILY = { ENRICHMENT_MAX_STALENESS_DAYS: '1' };

const sfi = (price = '150.000,00'): ListedProperty => ({
  code: CODE,
  modality: MODALITY.sfi,
  price,
});

const sfiPage = (dates: [string | undefined, string?]) =>
  detailPage({
    sfiDates: dates,
    firstPrice: '150.000,00',
    secondPrice: '120.500,50',
    photos: [],
    edital: null,
    matricula: null,
  });

/** A stored Decimal128 as a two-place string (AR-17: never a number). */
const money = (value: { toString(): string } | null | undefined) =>
  value == null ? null : new Decimal(value.toString()).toFixed(2);

describe('the public view after the detail collection (integration)', () => {
  const db = useTestDatabase();
  let h: ImportHarness;

  beforeAll(async () => {
    h = await createImportHarness(db.uri, brasiliaInstant(MON, HH(5)));
  });

  afterAll(async () => {
    await h.moduleRef.close();
  });

  beforeEach(async () => {
    await h.kit.auctionModel.deleteMany({});
    await h.kit.changeModel.deleteMany({});
    await h.kit.runModel.deleteMany({});
    await h.csvUploads.deleteMany({});
    h.storage.files.clear();
    h.caixa.reset();
    h.clock.set(brasiliaInstant(MON, HH(5)));
  });

  /** The property as the public API answers it at the harness's present. */
  async function view(code = CODE) {
    const doc = await stored(h, code);
    return new AuctionResponseDto(toAuction(doc as unknown as AuctionRecord, h.clock.now()));
  }

  async function rounds(code = CODE) {
    const doc = await stored(h, code);
    return (doc?.rounds ?? []).map((round) => ({
      label: round.label,
      price: money(round.minimumPrice),
      date: round.date?.toISOString() ?? null,
    }));
  }

  describe('the number of an auction date (BR-004-13, BR-004-15)', () => {
    it('reads a page with only the 2nd auction date as the 2nd round, at its price', async () => {
      h.caixa.serveDetailPage(pageUrl(CODE), sfiPage([undefined, SECOND_DATE]));

      await runDay(h, MON, csvList(MON, [sfi()]));

      expect(await rounds()).toEqual([
        { label: '2º Leilão', price: '120500.50', date: '2026-12-09T13:00:00.000Z' },
      ]);
      expect(await view()).toMatchObject({ currentMinimumPrice: '120500.50', active: true });
    });

    it('keeps the stored 1st round when a later page dates only the 2nd, with no change entry', async () => {
      h.caixa.serveDetailPage(pageUrl(CODE), sfiPage([FIRST_DATE, SECOND_DATE]));
      await runDay(h, MON, csvList(MON, [sfi()]), { env: DAILY });
      h.caixa.serveDetailPage(pageUrl(CODE), sfiPage([undefined, SECOND_DATE]));

      await runDay(h, TUE, csvList(TUE, [sfi()]), { env: DAILY });

      expect(await rounds()).toEqual([
        { label: '1º Leilão', price: '150000.00', date: '2026-11-30T13:00:00.000Z' },
        { label: '2º Leilão', price: '120500.50', date: '2026-12-09T13:00:00.000Z' },
      ]);
      expect(await view()).toMatchObject({ currentMinimumPrice: '150000.00' });
      expect(await entriesOf(h, CODE, 'DETAILS')).toEqual([]);
    });

    it('replaces the label a backfill guessed (a 2nd date stored as the 1st) with the page’s', async () => {
      // What migration 0012 made of a stored second-only date: no ordinal to read it from.
      await runDay(h, MON, csvList(MON, [sfi()]), { env: { SCRAPER_ENABLED: 'false' } });
      await h.kit.auctionModel.updateOne(
        { code: CODE },
        {
          $set: {
            rounds: [
              {
                label: '1º Leilão',
                minimumPrice: null,
                date: new Date('2026-12-09T13:00:00.000Z'),
              },
            ],
          },
        },
      );
      h.caixa.serveDetailPage(pageUrl(CODE), sfiPage([undefined, SECOND_DATE]));

      await runDay(h, TUE, csvList(TUE, [sfi()]));

      expect(await rounds()).toEqual([
        { label: '2º Leilão', price: '120500.50', date: '2026-12-09T13:00:00.000Z' },
      ]);
    });
  });
});
