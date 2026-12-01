// SPEC-005 BR-005-11, BR-005-22 and #197, at the HTTP level: what a refresh of a property's details
// (a modality change, or a return to the list) leaves on the property page and in the search. The
// real ListApplier and the public routes over a real MongoDB (Testcontainers); only the clock is a
// fake (TS-06). Everything the earlier sale collected (payment methods, expense rules, occupancy)
// is unknown again, in the stored fields the search filters on and in the page, the same.
//
// Calendar (Brasília): "now" is 2026-03-10 09h00.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getModelToken } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import request from 'supertest';
import { AuctionsModule } from '../../src/auctions/auctions.module.js';
import { brasiliaInstant } from '../../src/auctions/domain/import-schedule.js';
import { PhaseModality } from '../../src/auctions/domain/modality.js';
import { ListApplier } from '../../src/auctions/importer/list-applier.service.js';
import { AuctionEntity } from '../../src/auctions/schemas/auction.schema.js';
import { createAuthTestApp, type AuthTestApp } from '../support/auth-test-app.js';
import { aRow, LIST_DAY } from '../support/list-applier.js';
import { useTestDatabase } from '../support/test-database.js';

const NOW = brasiliaInstant('2026-03-10', 540);
const LATER = new Date(NOW.getTime() + 10 * 24 * 60 * 60 * 1000);
const money = (value: string) => Types.Decimal128.fromString(value);
const newRun = () => new Types.ObjectId().toHexString();
/**
 * A list row at the seeded address: the list's own address lays over the stored one, so a row at
 * the default address (SP) would move the property out of `state=RN` and every search assertion
 * below would pass whatever the refresh did.
 */
const row = (code: string, overrides: Parameters<typeof aRow>[1] = {}) =>
  aRow(code, {
    address: { city: 'NATAL', state: 'RN' },
    ...overrides,
  });
const RULES = [{ type: 'Condomínio', description: 'Sob responsabilidade do comprador' }];

/** A collected SFI property of an earlier sale: every detail field known, in the top level and the phase. */
function collected(code: string, overrides: Record<string, unknown> = {}) {
  const phase = {
    modality: 'SFI_AUCTION',
    minimumPrice: money('150000'),
    phaseDates: [LATER],
    paymentMethods: ['FGTS'],
    expenseRules: RULES,
  };
  return {
    code,
    available: true,
    address: { state: 'RN', city: 'NATAL' },
    appraisalPrice: money('200000'),
    phases: [phase],
    currentPhase: phase,
    rounds: [{ label: '1º Leilão', minimumPrice: money('150000'), date: LATER }],
    currentRoundLabel: '1º Leilão',
    paymentMethods: ['FGTS'],
    expenseRules: RULES,
    occupancy: 'OCCUPIED',
    detailsCollectedAt: new Date(NOW.getTime() - 24 * 60 * 60 * 1000),
    fulfilled: true,
    listSeenAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

describe('a refresh clears the details of the earlier sale (integration)', () => {
  const db = useTestDatabase();
  let harness: AuthTestApp;
  let model: Model<unknown>;
  let applier: ListApplier;

  const server = () => harness.app.getHttpServer() as Parameters<typeof request>[0];
  const open = async (code: string) => (await request(server()).get(`/api/auctions/${code}`)).body;
  const searched = async (query: string) =>
    ((await request(server()).get(`/api/auctions?${query}`)).body.items as { code: string }[])
      .map((item) => item.code)
      .sort();
  const apply = (rows: ReturnType<typeof aRow>[]) =>
    applier.apply({ runId: newRun(), rows, generatedOn: LIST_DAY, minRowRatio: 0 });

  beforeAll(async () => {
    harness = await createAuthTestApp(db, [AuctionsModule], {
      IMPORT_ENABLED: 'false',
      SCRAPER_ENABLED: 'false',
      REMINDERS_ENABLED: 'false',
    });
    model = harness.moduleRef.get<Model<unknown>>(getModelToken(AuctionEntity.name));
    applier = harness.moduleRef.get(ListApplier, { strict: false });
  });

  afterAll(async () => {
    await harness.app.close();
  });

  beforeEach(async () => {
    await model.deleteMany({});
    harness.clock.set(NOW);
  });

  const UNKNOWN = {
    detailsCollectedAt: null,
    paymentMethods: null,
    expenseRules: null,
    occupancy: null,
    rounds: null,
  };

  it('a modality change answers unknown details, and the search no longer finds it by payment method', async () => {
    await model.collection.insertOne(collected('R1'));
    // The control: the same property of the same list, not refreshed (nothing changed for it).
    await model.collection.insertOne(collected('R4'));
    expect(await searched('state=RN&paymentMethods=FGTS')).toEqual(['R1', 'R4']);

    await apply([row('R1', { modality: PhaseModality.DIRECT_ONLINE_SALES }), row('R4')]);

    expect(await open('R1')).toMatchObject(UNKNOWN);
    expect(await open('R4')).toMatchObject({ paymentMethods: ['FGTS'], occupancy: 'OCCUPIED' });
    // Still in the state (so the empty answers below mean something), no longer an FGTS property.
    expect(await searched('state=RN&city=NATAL')).toEqual(['R1', 'R4']);
    expect(await searched('state=RN&paymentMethods=FGTS')).toEqual(['R4']);
    // BR-005-11, D-51: an unknown occupancy is not excluded by an occupancy filter.
    expect(await searched('state=RN&occupancy=OCCUPIED')).toEqual(['R1', 'R4']);
    expect(await searched('state=RN&occupancy=UNOCCUPIED')).toEqual(['R1']);
  });

  it('a property that returned to the list answers unknown details, and the search no longer finds it', async () => {
    await model.collection.insertOne(collected('R2', { available: false }));

    await apply([row('R2')]);

    expect(await open('R2')).toMatchObject({ ...UNKNOWN, available: true });
    expect(await searched('state=RN&city=NATAL')).toEqual(['R2']);
    expect(await searched('state=RN&paymentMethods=FGTS')).toEqual([]);
    expect(await searched('state=RN&occupancy=OCCUPIED')).toEqual(['R2']);
  });

  it('a property that returned and was never collected (no read stamp) is refreshed too', async () => {
    // The commonest production shape: the earlier sale was never collected, so the stamp is null
    // and the guard compares against null (`read = null`).
    await model.collection.insertOne(
      collected('R5', { available: false, detailsCollectedAt: null, paymentMethods: null }),
    );

    await apply([row('R5')]);

    expect(await open('R5')).toMatchObject({ ...UNKNOWN, available: true });
    expect(await model.collection.findOne({ code: 'R5' })).toMatchObject({
      detailsCollectedAt: null,
      fulfilled: false,
    });
  });

  it('a property whose rounds all passed answers unknown details too', async () => {
    await model.collection.insertOne(
      collected('R3', {
        rounds: [
          {
            label: '1º Leilão',
            minimumPrice: money('150000'),
            date: new Date(NOW.getTime() - 1000),
          },
        ],
      }),
    );

    await apply([row('R3')]);

    expect(await open('R3')).toMatchObject(UNKNOWN);
  });
});
