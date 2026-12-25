// The world the daily digest specs run in (SPEC-008 part F): the real job and its modules on the
// spec's own database, with a fake clock and a fake mailer (TS-06, TS-07). Accounts, follows,
// properties, completed imports and change entries are written directly, in their stored shapes, so
// a spec can move the calendar by days without signing in again. Fake values only (TS-27).
import { getConnectionToken } from '@nestjs/mongoose';
import { type Connection, type mongo, Types } from 'mongoose';
import { DigestModule } from '../../src/notifications/digest/digest.module.js';
import { DigestJob } from '../../src/notifications/digest/digest.job.js';
import { DigestRunService } from '../../src/notifications/digest/digest-run.service.js';
import { JobExecutionService } from '../../src/common/services/job-execution.service.js';
import type { SchedulerConfig } from '../../src/config/scheduler.config.js';
import { createAuthTestApp, type AuthTestApp } from './auth-test-app.js';
import type { TestDatabase } from './test-database.js';

/** 07:00 in Brasília on a day of January 2099: after that day's 06:40 update. */
export const morningOf = (day: number) => new Date(Date.UTC(2099, 0, day, 10, 0));
/** 06:40 in Brasília on that day. */
export const updateOf = (day: number) => new Date(Date.UTC(2099, 0, day, 9, 40));
export const dayText = (day: number) => `2099-01-${String(day).padStart(2, '0')}`;

export interface DigestAccount {
  id: string;
  email: string;
}

/** The collections a spec writes or the job writes; emptied between specs. */
const COLLECTIONS = [
  'users',
  'favorites',
  'savedfilters',
  'savedfilteralerts',
  'notificationpreferences',
  'notificationlogs',
  'auctions',
  'importruns',
  'propertychanges',
  'digestdeliveries',
  'digestruns',
  'jobexecutions',
];

export async function createDigestApp(db: TestDatabase, env: Record<string, string> = {}) {
  const harness: AuthTestApp = await createAuthTestApp(db, [DigestModule], {
    IMPORT_ENABLED: 'false',
    SCRAPER_ENABLED: 'false',
    REMINDERS_ENABLED: 'false',
    DIGEST_ENABLED: 'true',
    // BR-008-12: required beside the switch (env.schema.ts).
    UNSUBSCRIBE_SECRET: 'fake-unsubscribe-key-of-32-bytes-or-more',
    ...env,
  });
  const connection = harness.moduleRef.get<Connection>(getConnectionToken());
  const collection = (name: string) => connection.collection(name);
  const job = harness.moduleRef.get(DigestJob);
  const { clock, mailbox } = harness;
  let counter = 0;

  const account = async (extra: Record<string, unknown> = {}): Promise<DigestAccount> => {
    counter += 1;
    const _id = new Types.ObjectId();
    const email = `conta-${counter}@example.test`;
    await collection('users').insertOne({
      _id,
      name: 'Conta Ficticia',
      email,
      emailVerified: true,
      status: 'active',
      ...extra,
    });
    return { id: _id.toString(), email };
  };

  const property = (code: string, extra: Record<string, unknown> = {}) =>
    collection('auctions').insertOne({
      code,
      available: true,
      title: `Casa ${code}`,
      address: { state: 'RN', city: 'NATAL' },
      propertyType: 'Casa',
      rounds: [],
      listSeenAt: clock.now(),
      updatedAt: clock.now(),
      ...extra,
    });

  const favorite = (who: DigestAccount, code: string, createdAt: Date = clock.now()) =>
    collection('favorites').insertOne({
      userId: new Types.ObjectId(who.id),
      auctionCode: code,
      auction: new Types.ObjectId(),
      createdAt,
      updatedAt: createdAt,
    });

  /** A saved filter with alerts on; `known` is its baseline (BR-008-15). */
  const alertFilter = async (
    who: DigestAccount,
    known: string[],
    { name = 'Casas no RN', filters = { state: 'RN' } as Record<string, unknown> } = {},
  ): Promise<string> => {
    counter += 1;
    const _id = new Types.ObjectId();
    const userId = new Types.ObjectId(who.id);
    const at = clock.now();
    await collection('savedfilters').insertOne({
      _id,
      userId,
      name,
      nameKey: `${name.toLowerCase()}-${counter}`,
      slot: counter,
      filters,
      alertsEnabled: true,
      alertsEnabledAt: at,
      createdAt: at,
      updatedAt: at,
    });
    await collection('savedfilteralerts').insertOne({
      userId,
      savedFilterId: _id,
      baselineAt: at,
      knownCodes: known,
    });
    return _id.toString();
  };

  /** A daily update that completed (BR-004-23). */
  const completedImport = async (
    day: number,
    completedAt: Date = updateOf(day),
  ): Promise<Types.ObjectId> => {
    const _id = new Types.ObjectId();
    await collection('importruns').insertOne({
      _id,
      brasiliaDate: dayText(day),
      startedAt: updateOf(day),
      outcome: 'SUCCESS',
      updateCompletedAt: completedAt,
    });
    return _id;
  };

  const priceDrop = (code: string, at: Date, from = '200000.00', to = '150000.00') =>
    collection('propertychanges').insertOne({
      propertyCode: code,
      importRunId: new Types.ObjectId(),
      source: 'LIST',
      type: 'PRICE_DROPPED',
      relevant: true,
      field: 'currentMinimumPrice',
      oldValue: from,
      newValue: to,
      createdAt: at,
    });

  const rows = <T = Record<string, unknown>>(
    name: string,
    filter: mongo.Filter<mongo.Document> = {},
    projection: mongo.Document = {},
  ) => collection(name).find(filter, { projection }).toArray() as Promise<T[]>;
  const deliveryOf = async (who: DigestAccount) =>
    (await rows('digestdeliveries', { userId: new Types.ObjectId(who.id) }))[0];
  const emailsTo = (who: DigestAccount) =>
    mailbox.digestEmails.filter((sent) => sent.email === who.email).map((sent) => sent.message);
  /** The property codes a message links to, in order. */
  const codesIn = (text: string) =>
    [...text.matchAll(/\/auction\/(\S+)/g)].map((found) => found[1]);

  return {
    harness,
    clock,
    mailbox,
    job,
    collection,
    rows,
    account,
    property,
    favorite,
    alertFilter,
    completedImport,
    priceDrop,
    deliveryOf,
    emailsTo,
    codesIn,
    /**
     * A new process of the job, the switch as given: what a deploy that changes it starts. Its
     * ticks run on the same database and clock.
     */
    restart(enabled: boolean): { tickAt(now: Date): Promise<void> } {
      const next = new DigestJob(
        harness.moduleRef.get(DigestRunService),
        harness.moduleRef.get(JobExecutionService, { strict: false }),
        { digest: { enabled } } as SchedulerConfig,
      );
      return {
        async tickAt(now: Date) {
          clock.set(now);
          await next.tick();
        },
      };
    },
    /** One tick of the job at `now`. */
    async tickAt(now: Date): Promise<void> {
      clock.set(now);
      await job.tick();
    },
    async reset(now: Date): Promise<void> {
      clock.set(now);
      mailbox.digestEmails.length = 0;
      mailbox.digestFailures.length = 0;
      await Promise.all(COLLECTIONS.map((name) => collection(name).deleteMany({})));
    },
    close: () => harness.app.close(),
  };
}

export type DigestApp = Awaited<ReturnType<typeof createDigestApp>>;
