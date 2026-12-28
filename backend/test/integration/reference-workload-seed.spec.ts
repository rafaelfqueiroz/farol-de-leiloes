// SPEC-003 BR-003-08: the reference-workload seed on a real MongoDB — the schemas' indexes are
// built, the documents are what the API reads, the seeded accounts sign in, and a second run
// changes nothing.
import * as bcrypt from 'bcrypt';
import { createConnection, type Connection } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SEED_ACCOUNTS } from '../../scripts/reference-workload/accounts.js';
import { FIXTURE_AUCTIONS } from '../../scripts/reference-workload/catalog.js';
import { SEED_IMPORT_RUNS } from '../../scripts/reference-workload/import-runs.js';
import { seedReferenceWorkload } from '../../scripts/reference-workload/seed.js';
import { IMPORT_FAILURE_REASONS } from '../../src/auctions/domain/import-failure-reasons.js';
import { toAuction } from '../../src/auctions/auction.mapper.js';
import type { AuctionRecord } from '../../src/auctions/interfaces/auction.interface.js';
import { useTestDatabase } from '../support/test-database.js';

const db = useTestDatabase();
const host = new URL(db.uri).hostname;
const options = {
  uri: db.uri,
  auctions: 300,
  seed: 3,
  referenceDate: new Date('2026-03-02T12:00:00Z'),
  allowHosts: [host], // the Testcontainers MongoDB of this run, named explicitly (DV-19)
};

let connection: Connection;

beforeAll(async () => {
  // The seed records the documents in force on the day it runs: the day is pinned, so the versions
  // expected below do not depend on when the suite runs (TS-06).
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-15T12:00:00.000Z') });
  await seedReferenceWorkload(options);
  connection = await createConnection(db.uri).asPromise();
});

afterAll(async () => {
  vi.useRealTimers();
  await connection.close();
});

describe('BR-003-08: seedReferenceWorkload', () => {
  it('writes the fixtures and the generated catalog', async () => {
    expect(await connection.collection('auctions').countDocuments()).toBe(
      300 + Object.keys(FIXTURE_AUCTIONS).length,
    );
  });

  it('builds the auction indexes the schema declares before writing (AR-35)', async () => {
    const names = (await connection.collection('auctions').indexes()).map((index) => index.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'code_1',
        'address.state_1_address.city_1',
        'currentPhase.modality_1',
        'currentPhase.minimumPrice_1',
      ]),
    );
  });

  it('stores an auction the API reads back: 26/01/2026 10h00 Brasília is 13:00 UTC', async () => {
    const stored = await connection
      .collection<AuctionRecord>('auctions')
      .findOne({ code: FIXTURE_AUCTIONS.BRASILIA_TEN_AM });
    if (!stored) throw new Error('fixture auction missing');
    const auction = toAuction(stored, new Date('2026-01-15T12:00:00.000Z'));
    expect(auction.currentPhase?.phaseDates).toEqual([new Date('2026-01-26T13:00:00.000Z')]);
    expect(auction.currentPhase?.minimumPrice?.toFixed(2)).toBe('180000.00');
    expect(auction.available).toBe(true);
  });

  const read = async (code: string) => {
    const stored = await connection.collection<AuctionRecord>('auctions').findOne({ code });
    if (!stored) throw new Error(`fixture ${code} missing`);
    return toAuction(stored, new Date('2026-03-02T12:00:00.000Z'));
  };

  it('BR-005-22, AC-9, AC-10, AC-17: unknown reads null, collected-with-none reads []', async () => {
    // pending: the list never wrote a payment method, the detail page was not read
    expect((await read(FIXTURE_AUCTIONS.RN_NATAL_PAYMENTS_UNKNOWN)).paymentMethods).toBeNull();
    // collected, occupancy not stated by Caixa
    expect((await read(FIXTURE_AUCTIONS.RN_NATAL_OCCUPANCY_UNKNOWN)).occupancy).toBeNull();
    // collected, Caixa published nothing: an empty list, not unknown
    const none = await read(FIXTURE_AUCTIONS.COLLECTED_NO_LISTS);
    expect(none.paymentMethods).toEqual([]);
    expect(none.expenseRules).toEqual([]);
  });

  it('SPEC-005: the API reads the fixtures back in their three states', async () => {
    const sfi = await read(FIXTURE_AUCTIONS.SFI_SECOND_ROUND_CURRENT);
    expect(sfi.currentRound?.label).toBe('2º Leilão');
    expect(sfi.currentMinimumPrice?.toFixed(2)).toBe('140000.00');
    expect(sfi.active).toBe(true);
    const pending = await read(FIXTURE_AUCTIONS.DETAILS_PENDING);
    expect([pending.paymentMethods, pending.expenseRules, pending.occupancy]).toEqual([
      null,
      null,
      null,
    ]);
    expect(pending.photoUrls).toEqual([]);
    const natal = await read(FIXTURE_AUCTIONS.RN_NATAL_FGTS_FINANCING);
    expect(natal.paymentMethods).toEqual(['FGTS', 'FINANCING']);
    expect(natal.documents.edital.available).toBe(true);
    expect(natal.documents.matricula.available).toBe(true);
    expect(natal.photoUrls).toHaveLength(3);
    const gone = await read(FIXTURE_AUCTIONS.UNAVAILABLE_30_DAYS);
    expect([gone.available, gone.active]).toEqual([false, false]);
    expect(gone.listSeenAt).toEqual(new Date('2026-01-31T12:00:00.000Z'));
    // The shared page of the axe and performance runs stays active; a past round is what ends it.
    expect((await read(FIXTURE_AUCTIONS.BRASILIA_TEN_AM)).active).toBe(true);
    const past = await read(FIXTURE_AUCTIONS.PAST_ROUND);
    expect([past.available, past.active]).toEqual([true, false]);
  });

  it('seeds the accounts, verified or not as stated, with passwords that verify as UsersService hashes them', async () => {
    for (const account of Object.values(SEED_ACCOUNTS)) {
      const user = await connection.collection('users').findOne({ email: account.email });
      expect(user?.emailVerified).toBe(account.emailVerified);
      // BR-012-06, BR-012-14: the seed writes none of the old per-person plan fields.
      for (const field of [
        'role',
        'subscriptionStatus',
        'stripeCustomerId',
        'stripeSubscriptionId',
      ]) {
        expect(user, field).not.toHaveProperty(field);
      }
      expect(user?.isAdmin).toBe(account.isAdmin);
      expect(await bcrypt.compare(account.password, String(user?.password))).toBe(true);
    }
  });

  it('SPEC-010: the accounts accepted the documents in force and have the WhatsApp request marked answered', async () => {
    for (const account of Object.values(SEED_ACCOUNTS)) {
      const user = await connection.collection('users').findOne({ email: account.email });
      expect(user?.whatsappPromptAnsweredAt).toBeInstanceOf(Date);
      const accepted = await connection
        .collection('consents')
        .find({ userId: user?._id })
        .toArray();
      expect(accepted.map((row) => [row.documentType, row.version, row.method]).sort()).toEqual([
        ['privacy', '0.3', 'signup_email'],
        ['terms', '0.1', 'signup_email'],
      ]);
    }
  });

  it('SPEC-004: seeds Import Runs of every result, more than one page of them', async () => {
    const stored = await connection.collection('importruns').find().toArray();
    expect(stored.length).toBeGreaterThan(20);
    expect([...new Set(stored.map((run) => String(run.outcome)))].sort()).toEqual([
      'FAILED',
      'NO_NEW_LIST',
      'NO_UPDATE',
      'REJECTED_LIST',
      'SUCCESS',
    ]);
    // one in progress (applied, update not complete) and one with its collection blocked
    expect(
      stored.filter((run) => run.outcome === 'SUCCESS' && run.updateCompletedAt === null),
    ).toHaveLength(1);
    expect(stored.filter((run) => run.detailCollection?.blocked === true)).toHaveLength(1);
    for (const run of stored) {
      for (const code of run.failureReasons) expect(IMPORT_FAILURE_REASONS).toContain(code);
    }
  });

  it('is idempotent: a second run leaves the same counts', async () => {
    await seedReferenceWorkload(options);
    expect(await connection.collection('importruns').countDocuments()).toBe(
      SEED_IMPORT_RUNS.length,
    );
    expect(await connection.collection('auctions').countDocuments()).toBe(
      300 + Object.keys(FIXTURE_AUCTIONS).length,
    );
    const accounts = Object.keys(SEED_ACCOUNTS).length;
    expect(await connection.collection('users').countDocuments()).toBe(accounts);
    // the terms and the privacy policy, for each account
    expect(await connection.collection('consents').countDocuments()).toBe(2 * accounts);
  });

  it('SC-18, TS-27: re-seeding with another seed leaves no stale detail fields on pending auctions', async () => {
    await seedReferenceWorkload({ ...options, seed: 4 });
    const pending = await connection
      .collection('auctions')
      .find({ detailsCollectedAt: null })
      .toArray();
    expect(pending.length).toBeGreaterThan(0);
    for (const auction of pending) {
      for (const key of ['paymentMethods', 'rounds', 'photos', 'matricula']) {
        expect(auction, `${String(auction.code)} ${key}`).not.toHaveProperty(key);
      }
    }
  });

  it('refuses a host it was not told is a test database (DV-19)', async () => {
    await expect(seedReferenceWorkload({ ...options, allowHosts: [] })).rejects.toThrow(
      'Refusing to seed',
    );
  });
});
