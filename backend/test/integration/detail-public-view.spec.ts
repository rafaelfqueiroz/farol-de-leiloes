// SPEC-004 BR-004-06, BR-004-11, BR-004-13..15: what the public API shows of a property once the
// daily import and the detail collection have both written it. The REAL orchestrator, list applier
// and detail pass on a real MongoDB (Testcontainers) under the production query setting (SC-10);
// Caixa, the clock and the pauses are fakes (TS-06, TS-07). Every expectation is worked out by
// hand. Regressions of the owner's review of PR #191.
//
// Calendar (Brasília): 2026-11-23 Monday ... 2026-11-27 Friday.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { toAuction } from '../../src/auctions/auction.mapper.js';
import { Decimal } from '../../src/common/money/money.js';
import { brasiliaInstant } from '../../src/auctions/domain/import-schedule.js';
import { AuctionResponseDto } from '../../src/auctions/dto/auction-response.dto.js';
import { toListRows } from '../../src/auctions/importer/list-rows.js';
import { normalizeRows, parseCaixaList } from '../../src/auctions/importer/parser.js';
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

  afterEach(() => {
    vi.restoreAllMocks();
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
      // The API's dates are the rounds', the kept 1st auction's included, not only the page's.
      expect((await view()).currentPhase?.phaseDates).toEqual([
        new Date('2026-11-30T13:00:00.000Z'),
        new Date('2026-12-09T13:00:00.000Z'),
      ]);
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
      // The correction is told once, as a change of rounds.
      expect(
        (await entriesOf(h, CODE, 'DETAILS')).map((e) => [e.type, e.field, e.oldValue, e.newValue]),
      ).toEqual([['MODALITY_OR_ROUND_CHANGED', 'rounds', '1º Leilão', '2º Leilão']]);
    });
  });

  // BR-004-06, DL-004-01: the daily list is authoritative for price. A change of its figure is the
  // price of the round current when that list is applied; DL-004-07: only that round, and an
  // unchanged figure never overrides what the page said of a round.
  describe('a list price held on a guessed backfill label (BR-004-06, DL-004-01)', () => {
    it('follows the auction to its numbered round when the page dates only the 2nd', async () => {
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

      // The same day: the list changes the price, then the page is collected.
      await runDay(h, TUE, csvList(TUE, [sfi('100.000,00')]));

      expect(await rounds()).toEqual([
        { label: '2º Leilão', price: '120500.50', date: '2026-12-09T13:00:00.000Z' },
      ]);
      expect(await view()).toMatchObject({
        currentMinimumPrice: '100000.00',
        currentPhase: { minimumPrice: '100000.00' },
      });
    });
  });

  describe('a list price change after the rounds were collected', () => {
    const NEXT_DAY_AFTER_FIRST = '2026-12-01'; // the day after the 1st auction of FIRST_DATE
    const bidding = (price: string): ListedProperty => ({
      code: CODE,
      modality: MODALITY.bidding,
      price,
    });
    const biddingPage = (singlePrice: string) =>
      detailPage({
        openBiddingDate: '30/12/2026 - 10h00',
        singlePrice,
        photos: [],
        edital: null,
        matricula: null,
      });
    const NOT_COLLECTED = { SCRAPER_ENABLED: 'false' };

    async function storedPrices() {
      const doc = await stored(h, CODE);
      return (doc?.rounds ?? []).map((round) => [
        money(round.minimumPrice),
        money((round as { listPrice?: { toString(): string } }).listPrice),
      ]);
    }
    const priceEntries = async () =>
      (await entriesOf(h, CODE))
        .filter((entry) => entry.field === 'currentMinimumPrice')
        .map((entry) => [entry.source, entry.type, entry.oldValue, entry.newValue]);

    async function collectedAt100000() {
      h.caixa.serveDetailPage(pageUrl(CODE), biddingPage('100.000,00'));
      await runDay(h, MON, csvList(MON, [bidding('100.000,00')]), { env: DAILY });
    }

    it('shows the new price and discount at once, while the page budget goes to a new property', async () => {
      await collectedAt100000();
      expect(await view()).toMatchObject({
        currentMinimumPrice: '100000.00',
        discountPercent: '50.00',
      });
      h.caixa.serveDetailPage(pageUrl('0002'), biddingPage('100.000,00'));

      const run = await runDay(
        h,
        TUE,
        csvList(TUE, [bidding('90.000,00'), { code: '0002', modality: MODALITY.bidding }]),
        { env: { ENRICHMENT_DAILY_PAGES: '1' } },
      );

      expect(run?.collection).toMatchObject({ collected: 1, pages: 1 });
      expect(await view()).toMatchObject({
        currentMinimumPrice: '90000.00',
        discountPercent: '55.00',
      });
      // The collected price is kept beside the list's.
      expect(await storedPrices()).toEqual([['100000.00', '90000.00']]);
      expect(await priceEntries()).toEqual([['LIST', 'PRICE_DROPPED', '100000.00', '90000.00']]);
    });

    it('stands over a stale page, an agreeing one, and a later return to the old figure', async () => {
      await collectedAt100000();
      const dayOf = async (day: string, page: string, listed = '90.000,00') => {
        h.caixa.serveDetailPage(pageUrl(CODE), biddingPage(page));
        await runDay(h, day, csvList(day, [bidding(listed)]), { env: DAILY });
        expect(await view()).toMatchObject({ currentMinimumPrice: '90000.00' });
      };

      // The same day's pass reads the page again: it still says 100 000.
      await dayOf(TUE, '100.000,00');
      expect(await storedPrices()).toEqual([['100000.00', '90000.00']]);
      // The page agrees...
      await dayOf('2026-11-25', '90.000,00');
      // ... and later shows the old figure again, while the list never changed (DL-004-01).
      await dayOf('2026-11-26', '100.000,00');

      expect(await storedPrices()).toEqual([['100000.00', '90000.00']]);
      // Told once, by the list: no collection added or reverted it.
      expect(await priceEntries()).toEqual([['LIST', 'PRICE_DROPPED', '100000.00', '90000.00']]);
    });

    it('holds a change that lands on the page’s own figure against a later page', async () => {
      // The page says 100 000 while the list says 150 000: an unchanged figure, the page's shows.
      h.caixa.serveDetailPage(pageUrl(CODE), biddingPage('100.000,00'));
      await runDay(h, MON, csvList(MON, [bidding('150.000,00')]), { env: DAILY });
      await runDay(h, TUE, csvList(TUE, [bidding('100.000,00')]), { env: NOT_COLLECTED });
      h.caixa.serveDetailPage(pageUrl(CODE), biddingPage('150.000,00'));

      await runDay(h, '2026-11-25', csvList('2026-11-25', [bidding('100.000,00')]), { env: DAILY });

      expect(await view()).toMatchObject({ currentMinimumPrice: '100000.00' });
      expect(await priceEntries()).toEqual([]);
    });

    it('never reaches the next round, and the clock compares with the price that was shown', async () => {
      h.caixa.serveDetailPage(pageUrl(CODE), sfiPage([FIRST_DATE, SECOND_DATE]));
      await runDay(h, MON, csvList(MON, [sfi()]));
      await runDay(h, TUE, csvList(TUE, [sfi('140.000,00')]), { env: NOT_COLLECTED });
      expect(await view()).toMatchObject({ currentMinimumPrice: '140000.00' });

      // 10h00 of the 1st auction: the 2nd round's own price, with no import.
      h.clock.set(brasiliaInstant('2026-11-30', HH(10)));
      expect(await view()).toMatchObject({ currentMinimumPrice: '120500.50' });

      await runDay(h, NEXT_DAY_AFTER_FIRST, csvList(NEXT_DAY_AFTER_FIRST, [sfi('140.000,00')]), {
        env: NOT_COLLECTED,
      });

      expect(await view()).toMatchObject({ currentMinimumPrice: '120500.50' });
      expect(await priceEntries()).toEqual([
        ['LIST', 'PRICE_DROPPED', '150000.00', '140000.00'],
        ['CLOCK', 'PRICE_DROPPED', '140000.00', '120500.50'],
      ]);
    });

    it('records one drop when the list moves to the 2nd price as the round does', async () => {
      h.caixa.serveDetailPage(pageUrl(CODE), sfiPage([FIRST_DATE, SECOND_DATE]));
      await runDay(h, MON, csvList(MON, [sfi()]));

      await runDay(h, NEXT_DAY_AFTER_FIRST, csvList(NEXT_DAY_AFTER_FIRST, [sfi('120.500,50')]), {
        env: NOT_COLLECTED,
      });

      expect(await view()).toMatchObject({ currentMinimumPrice: '120500.50' });
      expect(await priceEntries()).toEqual([['CLOCK', 'PRICE_DROPPED', '150000.00', '120500.50']]);
    });

    it('records the drop itself when the round before had no price for the clock', async () => {
      // The page prices only the 2nd auction: the list's 150 000 is what shows during the 1st.
      h.caixa.serveDetailPage(
        pageUrl(CODE),
        detailPage({
          sfiDates: [FIRST_DATE, SECOND_DATE],
          firstPrice: '-',
          secondPrice: '120.500,50',
          photos: [],
          edital: null,
          matricula: null,
        }),
      );
      await runDay(h, MON, csvList(MON, [sfi()]));
      expect(await view()).toMatchObject({ currentMinimumPrice: '150000.00' });

      await runDay(h, NEXT_DAY_AFTER_FIRST, csvList(NEXT_DAY_AFTER_FIRST, [sfi('120.500,50')]), {
        env: NOT_COLLECTED,
      });

      expect(await view()).toMatchObject({ currentMinimumPrice: '120500.50' });
      expect(await priceEntries()).toEqual([['LIST', 'PRICE_DROPPED', '150000.00', '120500.50']]);
    });

    it.each([
      ['the modality changes', [{ code: CODE, modality: MODALITY.direct, price: '95.000,00' }]],
      ['the property leaves the list and returns', null],
    ])('is dropped with the rounds when %s', async (_, changed) => {
      const other = { code: '0002', modality: MODALITY.bidding };
      const others = [other, { ...other, code: '0003' }, { ...other, code: '0004' }];
      const all = [...others, { ...other, code: '0005' }];
      h.caixa.serveDetailPage(pageUrl(CODE), biddingPage('100.000,00'));
      await runDay(h, MON, csvList(MON, [bidding('100.000,00'), ...all]), { env: DAILY });
      await runDay(h, TUE, csvList(TUE, [bidding('90.000,00'), ...all]), { env: NOT_COLLECTED });
      expect(await storedPrices()).toEqual([['100000.00', '90000.00']]);

      let day = '2026-11-25';
      let rows: ListedProperty[] = [...(changed ?? []), ...all];
      if (changed === null) {
        await runDay(h, day, csvList(day, all), { env: NOT_COLLECTED });
        day = '2026-11-26';
        rows = [bidding('95.000,00'), ...all];
      }
      await runDay(h, day, csvList(day, rows), { env: NOT_COLLECTED });

      expect((await stored(h, CODE))?.rounds).toBeUndefined();
      expect(await view()).toMatchObject({ currentMinimumPrice: '95000.00' });
    });

    // BR-004-07: which round a list's price is for is fixed by the list (the round current at
    // 00h00 Brasília of its generation day), never by when it happens to be applied.
    describe('and the list is retried across the end of the 1st round', () => {
      const SWITCH = '2026-11-30'; // the 1st auction ends at 10h00 of this day
      const AFTER_SWITCH = '2026-12-01';
      const listOfSwitchDay = () => csvList(SWITCH, [sfi('140.000,00')]);

      async function collectedBothRounds() {
        h.caixa.serveDetailPage(pageUrl(CODE), sfiPage([FIRST_DATE, SECOND_DATE]));
        await runDay(h, MON, csvList(MON, [sfi()]));
      }
      const apply = (day: string, csv: string, minutes = HH(9)) =>
        runDay(h, day, csv, { env: NOT_COLLECTED, minutes });
      /** The next apply dies after its change entries and before any property write. */
      const dieBeforeTheNextWrite = () =>
        vi
          .spyOn(h.kit.properties, 'applyChunk')
          .mockRejectedValueOnce(new Error('connection lost'));
      /** The 1st round holds the list's figure, the 2nd its own price, which is shown. */
      async function expectTheFirstRoundPriced() {
        expect(await storedPrices()).toEqual([
          ['150000.00', '140000.00'],
          ['120500.50', null],
        ]);
        expect(await view()).toMatchObject({ currentMinimumPrice: '120500.50' });
      }
      const LIST_DROP = ['LIST', 'PRICE_DROPPED', '150000.00', '140000.00'];
      const CLOCK_DROP = ['CLOCK', 'PRICE_DROPPED', '140000.00', '120500.50'];

      it('prices the 1st round when it is applied uninterrupted', async () => {
        await collectedBothRounds();

        await apply(SWITCH, listOfSwitchDay());
        await apply(AFTER_SWITCH, csvList(AFTER_SWITCH, [sfi('140.000,00')]));

        await expectTheFirstRoundPriced();
        expect(await priceEntries()).toEqual([LIST_DROP, CLOCK_DROP]);
      });

      it('prices the same round when retried the same day after the round ended', async () => {
        await collectedBothRounds();
        dieBeforeTheNextWrite();
        await apply(SWITCH, listOfSwitchDay());
        expect(await storedPrices()).toEqual([
          ['150000.00', null],
          ['120500.50', null],
        ]);

        const run = await apply(SWITCH, listOfSwitchDay(), HH(10, 30));

        expect(run?.outcome).toBe('SUCCESS');
        await expectTheFirstRoundPriced();
        // Told once. The clock's drop of this run shares the entry's key (run, field, type).
        expect(await priceEntries()).toEqual([LIST_DROP]);
      });

      it('prices the same round when the same list is applied the next day', async () => {
        await collectedBothRounds();
        dieBeforeTheNextWrite();
        await apply(SWITCH, listOfSwitchDay());

        const run = await apply(AFTER_SWITCH, listOfSwitchDay());

        expect(run?.outcome).toBe('SUCCESS');
        await expectTheFirstRoundPriced();
        // As uninterrupted: the retry records no second list entry.
        expect(await priceEntries()).toEqual([LIST_DROP, CLOCK_DROP]);
      });

      it('prices the 2nd round with a list generated after the switch', async () => {
        await collectedBothRounds();

        await apply(AFTER_SWITCH, csvList(AFTER_SWITCH, [sfi('118.000,00')]));

        expect(await storedPrices()).toEqual([
          ['150000.00', null],
          ['120500.50', '118000.00'],
        ]);
        expect(await view()).toMatchObject({ currentMinimumPrice: '118000.00' });
        expect(await priceEntries()).toEqual([['LIST', 'PRICE_DROPPED', '120500.50', '118000.00']]);
      });
    });

    it('ends the same when the same list is applied again', async () => {
      await collectedAt100000();
      const list = csvList(TUE, [bidding('90.000,00')]);
      const run = await runDay(h, TUE, list, { env: NOT_COLLECTED });
      const before = await stored(h, CODE);

      await h.kit.applier.apply({
        runId: run?.id ?? '',
        generatedOn: TUE,
        rows: toListRows(normalizeRows(parseCaixaList(list).rows)).rows,
        minRowRatio: 0,
      });

      const after = await stored(h, CODE);
      expect(after?.rounds).toEqual(before?.rounds);
      expect(await view()).toMatchObject({ currentMinimumPrice: '90000.00' });
      expect(await priceEntries()).toEqual([['LIST', 'PRICE_DROPPED', '100000.00', '90000.00']]);
    });
  });

  describe('a page without auction dates (BR-004-11, BR-004-15)', () => {
    const noDates = (methods: ('own' | 'fgts' | 'financing')[] | null) =>
      detailPage({ methods, photos: [], edital: null, matricula: null });
    const rules = [{ type: 'Condomínio', description: 'Sob responsabilidade do comprador.' }];

    /** The phase the API shows as current, and the last of its history. */
    async function phases() {
      const answered = await view();
      return [answered.currentPhase, answered.phases[answered.phases.length - 1]];
    }

    it('shows the payment methods and expense rules it states, only the dates unknown', async () => {
      h.caixa.serveDetailPage(pageUrl(CODE), noDates(['own', 'fgts', 'financing']));

      await runDay(h, MON, csvList(MON, [sfi()]));

      expect((await view()).fulfilled).toBe(true);
      for (const phase of await phases()) {
        expect(phase?.paymentMethods).toEqual(['OWN_RESOURCES', 'FGTS', 'FINANCING']);
        expect(phase?.expenseRules).toEqual(rules);
        expect(phase?.phaseDates).toEqual([]); // the list's phase: no date known
      }
      expect(await rounds()).toEqual([]);
    });

    it('keeps the known dates, and what it does not state, while updating what it does', async () => {
      h.caixa.serveDetailPage(
        pageUrl(CODE),
        detailPage({
          sfiDates: [FIRST_DATE, SECOND_DATE],
          methods: ['own'],
          photos: [],
          edital: null,
          matricula: null,
        }),
      );
      await runDay(h, MON, csvList(MON, [sfi()]), { env: DAILY });
      const dates = [new Date('2026-11-30T13:00:00.000Z'), new Date('2026-12-09T13:00:00.000Z')];

      h.caixa.serveDetailPage(pageUrl(CODE), noDates(['own', 'financing']));
      await runDay(h, TUE, csvList(TUE, [sfi()]), { env: DAILY });

      for (const phase of await phases()) {
        expect(phase?.phaseDates).toEqual(dates);
        expect(phase?.paymentMethods).toEqual(['OWN_RESOURCES', 'FINANCING']);
      }

      // SC-33 review P2-1, BR-005-22: a page with no payment and no expense section says Caixa
      // published none now: the old values are not kept as current (the dates are, BR-004-15).
      h.caixa.serveDetailPage(pageUrl(CODE), noDates(null));
      await runDay(h, '2026-11-25', csvList('2026-11-25', [sfi()]), { env: DAILY });

      for (const phase of await phases()) {
        expect(phase?.phaseDates).toEqual(dates);
        expect(phase?.paymentMethods).toEqual([]);
        expect(phase?.expenseRules).toEqual([]);
      }
      expect(await view()).toMatchObject({
        paymentMethods: [],
        expenseRules: [],
        occupancy: null,
        detailsCollectedAt: expect.any(Date),
      });
    });
  });
  describe('the rounds dropped for a new collection (#197, BR-004-15, BR-005-22)', () => {
    it('shows unknown dates, no rounds and no current round, not the past ones, after the drop', async () => {
      h.caixa.serveDetailPage(pageUrl(CODE), sfiPage([FIRST_DATE, SECOND_DATE]));
      await runDay(h, MON, csvList(MON, [sfi()]), { env: DAILY });
      const dates = [new Date('2026-11-30T13:00:00.000Z'), new Date('2026-12-09T13:00:00.000Z')];
      const before = await view();
      expect(before.currentPhase?.phaseDates).toEqual(dates);

      // Every round has passed; the list still has the property, so its rounds are dropped and it
      // is collected again. The page dates nothing this time: nothing is made of it (BR-004-15).
      h.caixa.serveDetailPage(pageUrl(CODE), sfiPage([undefined, undefined]));
      const LATE = '2026-12-15';
      await runDay(h, LATE, csvList(LATE, [sfi()]), { env: DAILY });

      const after = await view();
      expect(after).toMatchObject({
        active: true,
        rounds: null,
        currentRound: null,
        currentPhase: { phaseDates: [] },
        phases: [{ phaseDates: [] }],
      });
      expect((await stored(h, CODE))?.currentRoundLabel ?? null).toBeNull();
    });
  });
});
