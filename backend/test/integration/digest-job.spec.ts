// Integration (SPEC-008 BR-008-22..28, BR-008-31..34, AC of part F, #8): the daily digest job over a
// real MongoDB, from a completed import to the message, the delivery log and what is kept for next
// time. Days move on a fake clock; the mailer is a fake (TS-06, TS-07).
//
// Every story starts the same way: on day 15 the first run records what already matches and sends
// nothing; the next completed update is day 16's.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getConnectionToken } from '@nestjs/mongoose';
import { type Connection, Types } from 'mongoose';
import { FavoritesJobReader } from '../../src/favorites/favorites-job-reader.service.js';
import { AuctionsService } from '../../src/auctions/auctions.service.js';
import { ImportRunService } from '../../src/auctions/import-runs/import-run.service.js';
import { PermanentMailError, TemporaryMailError } from '../../src/email/mailer.js';
import { DigestAccountService } from '../../src/notifications/digest/digest-account.service.js';
import { DigestComposer } from '../../src/notifications/digest/digest-composer.service.js';
import { DigestDeliveriesRepository } from '../../src/notifications/digest/digest-deliveries.repository.js';
import { DigestRunsRepository } from '../../src/notifications/digest/digest-runs.repository.js';
import { NotificationPreferencesService } from '../../src/notifications/notification-preferences.service.js';
import { UnsubscribeLinks } from '../../src/notifications/unsubscribe-links.js';
import { UnsubscribeService } from '../../src/notifications/unsubscribe.service.js';
import { NotificationLogsRepository } from '../../src/reminders/notification-logs.repository.js';
import { anAccessContext } from '../fakes/fake-access-sources.js';
import { createDigestApp, type DigestApp, morningOf, updateOf } from '../support/digest-app.js';
import { useTestDatabase } from '../support/test-database.js';

const MINUTE = 60_000;
const after = (instant: Date, minutes: number) => new Date(instant.getTime() + minutes * MINUTE);

describe('the daily digest job (integration)', () => {
  const db = useTestDatabase();
  let app: DigestApp;

  beforeAll(async () => {
    app = await createDigestApp(db);
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(async () => {
    await app.reset(morningOf(15));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** An account with a favorite (F1) and a filter on RN that already knows F1 and K1; primed. */
  async function followed() {
    await app.property('F1');
    await app.property('K1');
    const ana = await app.account();
    await app.favorite(ana, 'F1');
    const filterId = await app.alertFilter(ana, ['F1', 'K1']);
    await app.tickAt(morningOf(15));
    return { ana, filterId };
  }

  /** Day 16's update: a new property N1 and a price drop of the favorite. */
  async function dayTwo() {
    app.clock.set(updateOf(16));
    await app.property('N1');
    await app.priceDrop('F1', updateOf(16));
    await app.completedImport(16);
  }

  /** An import run opens as soon as the first account of the run has been handled. */
  function openImportAfterFirstAccount(importRun: Types.ObjectId): void {
    const accounts = app.harness.moduleRef.get(DigestAccountService);
    const deliver = accounts.deliver.bind(accounts);
    vi.spyOn(accounts, 'deliver').mockImplementationOnce(async (...args) => {
      const result = await deliver(...args);
      await app.collection('importruns').insertOne({
        _id: importRun,
        brasiliaDate: '2099-01-15',
        startedAt: morningOf(15),
        outcome: 'RUNNING',
        updateCompletedAt: null,
      });
      return result;
    });
  }

  /** The property leaves Caixa's list: flagged, with its change entry. */
  async function leaves(code: string, at: Date) {
    await app.collection('auctions').updateOne({ code }, { $set: { available: false } });
    await app.collection('propertychanges').insertOne({
      propertyCode: code,
      importRunId: new Types.ObjectId(),
      source: 'LIST',
      type: 'BECAME_UNAVAILABLE',
      relevant: true,
      field: 'available',
      oldValue: true,
      newValue: false,
      createdAt: at,
    });
  }

  const memoryOf = async (filterId: string) =>
    (await app.rows('savedfilteralerts', { savedFilterId: new Types.ObjectId(filterId) }))[0];

  it('DL-008-05: the first run records what matches and sends nothing', async () => {
    const { ana, filterId } = await followed();

    expect(app.mailbox.digestEmails).toEqual([]);
    expect(await app.deliveryOf(ana)).toMatchObject({
      state: 'DONE',
      outcome: 'PRIMED',
      cutoffAt: morningOf(15),
      day: null,
    });
    expect((await memoryOf(filterId))?.['knownCodes']).toEqual(['F1', 'K1']);
    expect(await app.rows('notificationlogs')).toEqual([]);
    const [run] = await app.rows('digestruns');
    expect(run).toMatchObject({ day: '2099-01-15', kind: 'PRIME', finishedAt: morningOf(15) });
    // The cursor, the only account id a run holds, is gone once the paging ends.
    expect(run?.['lastAccountId']).toBeNull();
    expect(await app.rows('jobexecutions')).toMatchObject([{ jobName: 'daily-digest' }]);
  });

  it('BR-008-22, BR-008-27, BR-008-33: after the day’s update, one message, logged and remembered', async () => {
    const { ana, filterId } = await followed();
    await dayTwo();

    await app.tickAt(morningOf(16));

    const [message, ...rest] = app.emailsTo(ana);
    expect(rest).toEqual([]);
    expect(message?.subject).toBe('Seu resumo de imóveis de 16/01/2099');
    expect(app.codesIn(message?.text ?? '')).toEqual(['N1', 'F1']);
    expect(message?.text).toContain('Preço caiu de R$ 200.000,00 para R$ 150.000,00');
    expect(message?.text).toContain('Novidades no filtro "Casas no RN"');
    expect(await app.deliveryOf(ana)).toMatchObject({
      state: 'DONE',
      outcome: 'SENT',
      day: '2099-01-16',
      cutoffAt: updateOf(16),
      claimToken: null,
      leaseUntil: null,
    });
    expect((await memoryOf(filterId))?.['knownCodes']).toEqual(['F1', 'K1', 'N1']);
    expect(await app.rows('notificationlogs')).toMatchObject([
      { userId: new Types.ObjectId(ana.id), eventType: 'DAILY_DIGEST', success: true },
    ]);
    // BR-008-12: the header address and the body link are one link, of this account's digest.
    const links = app.harness.moduleRef.get(UnsubscribeLinks, { strict: false });
    const token = message?.unsubscribeUrl?.split('/api/unsubscribe/')[1] ?? '';
    expect(links.read(token)).toEqual({ accountId: ana.id, kind: 'digest' });
    expect(message?.text).toContain(`/avisos/cancelar#${token}`);

    // Nothing more that day, whatever the number of ticks (BR-008-23).
    await app.tickAt(after(morningOf(16), 1));
    expect(app.emailsTo(ana)).toHaveLength(1);
  });

  it('BR-008-27, BR-008-34: HTML and text, short names, and "Ver todos" searches the saved criteria', async () => {
    const ana = await app.account();
    await app.alertFilter(ana, [], {
      name: 'Casas em Natal',
      filters: { state: 'RN', city: ['NATAL'], propertyType: ['Casa'], sort: 'price_desc' },
    });
    await app.tickAt(morningOf(15));
    app.clock.set(updateOf(16));
    // One more than a section shows.
    for (let number = 10; number <= 20; number += 1) {
      await app.property(`N${number}`, {
        address: { state: 'RN', city: 'NATAL', neighborhood: 'Tirol' },
      });
    }
    await app.completedImport(16);

    await app.tickAt(morningOf(16));

    const [message] = app.emailsTo(ana);
    const search = '/search?state=RN&city=NATAL&propertyType=Casa&sort=price_desc';
    expect(message?.text).toContain('- Novo: Casa em Tirol, NATAL/RN\n');
    expect(message?.text).toMatch(/\nMostrando 10 de 11\. Ver todos: http\S+\/search\?/);
    expect(message?.text).toContain(`${search}\n`);
    expect(message?.html).toContain('<html lang="pt-BR">');
    expect(message?.html).toContain('>Casa em Tirol, NATAL/RN</a>');
    expect(message?.html).toContain(`${search.replaceAll('&', '&amp;')}"`);
  });

  it('BR-008-25: with no completed update today, nothing is opened and nothing is sent', async () => {
    const { ana } = await followed();
    app.clock.set(updateOf(16));
    await app.property('N1');

    await app.tickAt(morningOf(16));

    expect(app.emailsTo(ana)).toEqual([]);
    expect(await app.rows('digestruns')).toHaveLength(1);
  });

  it('BR-008-26: an account with nothing to tell gets no message and no log row', async () => {
    const { ana } = await followed();
    await app.completedImport(16);

    await app.tickAt(morningOf(16));

    expect(app.emailsTo(ana)).toEqual([]);
    expect(await app.deliveryOf(ana)).toMatchObject({ state: 'DONE', outcome: 'EMPTY' });
    expect(await app.rows('notificationlogs')).toEqual([]);
  });

  it('BR-008-28: two claims of one account at once send one message', async () => {
    const { ana } = await followed();
    await dayTwo();
    app.clock.set(morningOf(16));
    const run = await app.harness.moduleRef.get(DigestRunsRepository).open({
      day: '2099-01-16',
      kind: 'SEND',
      upTo: updateOf(16),
      importRunId: new Types.ObjectId().toString(),
      dataDate: '2099-01-16',
      startedAt: morningOf(16),
    });
    const accounts = app.harness.moduleRef.get(DigestAccountService);
    const window = accounts.changeWindow(null, updateOf(16));

    const results = await Promise.all([1, 2, 3].map(() => accounts.deliver(ana.id, run, window)));

    expect(results.sort()).toEqual(['NOT_CLAIMED', 'NOT_CLAIMED', 'SENT']);
    expect(app.emailsTo(ana)).toHaveLength(1);
  });

  it('BR-008-31, BR-008-32: a failure before the send is retried after 5 minutes, once', async () => {
    const { ana } = await followed();
    await dayTwo();
    app.mailbox.digestFailures.push(new TemporaryMailError('MAIL_UNAVAILABLE'));

    await app.tickAt(morningOf(16));

    expect(app.emailsTo(ana)).toEqual([]);
    expect(await app.deliveryOf(ana)).toMatchObject({
      state: 'RETRY',
      attempts: 1,
      nextAttemptAt: after(morningOf(16), 5),
    });
    await app.tickAt(after(morningOf(16), 4));
    expect(app.emailsTo(ana)).toEqual([]);

    await app.tickAt(after(morningOf(16), 5));

    expect(app.emailsTo(ana)).toHaveLength(1);
    expect(await app.deliveryOf(ana)).toMatchObject({ state: 'DONE', attempts: 2 });
    const logs = await app.rows('notificationlogs');
    expect(logs.map((log) => log['success'])).toEqual([false, true]);
    expect(logs[0]?.['errorMessage']).toBe('MAIL_UNAVAILABLE');
  });

  it('after the send and before the commit: the claim expires and the message goes again', async () => {
    const { ana } = await followed();
    await dayTwo();
    const connection = app.harness.moduleRef.get<Connection>(getConnectionToken());
    const commit = vi
      .spyOn(connection, 'transaction')
      .mockRejectedValue(new Error('the process died here'));

    await app.tickAt(morningOf(16));

    expect(commit).toHaveBeenCalledTimes(4); // once, and again three times
    expect(app.emailsTo(ana)).toHaveLength(1);
    expect(await app.deliveryOf(ana)).toMatchObject({ state: 'SENDING' });
    commit.mockRestore();
    await app.tickAt(after(morningOf(16), 5)); // the lease still holds
    expect(app.emailsTo(ana)).toHaveLength(1);

    await app.tickAt(after(morningOf(16), 11));

    expect(app.emailsTo(ana)).toHaveLength(2);
    expect(await app.deliveryOf(ana)).toMatchObject({ state: 'DONE', outcome: 'SENT' });
  });

  it('after the commit: a delivery log that cannot be written sends nothing again', async () => {
    const { ana } = await followed();
    await dayTwo();
    const logs = app.harness.moduleRef.get(NotificationLogsRepository, { strict: false });
    vi.spyOn(logs, 'recordAccountEmailByJob').mockRejectedValue(new Error('down'));

    await app.tickAt(morningOf(16));
    await app.tickAt(after(morningOf(16), 11));

    expect(app.emailsTo(ana)).toHaveLength(1);
    expect(await app.deliveryOf(ana)).toMatchObject({ state: 'DONE' });
  });

  it('BR-008-14, ADR-006: alerts turned off while the digest is composed stay off', async () => {
    const { ana, filterId } = await followed();
    await dayTwo();
    const send = app.mailbox.sendDigestEmail.bind(app.mailbox);
    vi.spyOn(app.mailbox, 'sendDigestEmail').mockImplementationOnce(async (...args) => {
      await app.collection('savedfilteralerts').deleteMany({
        savedFilterId: new Types.ObjectId(filterId),
      });
      return send(...args);
    });

    await app.tickAt(morningOf(16));

    expect(app.emailsTo(ana)).toHaveLength(1);
    expect(await memoryOf(filterId)).toBeUndefined();
    expect(await app.deliveryOf(ana)).toMatchObject({ state: 'DONE' });
  });

  it('BR-008-24, BR-008-32: a day that fails is told the next day, with what came since', async () => {
    const { ana } = await followed();
    await dayTwo();
    app.mailbox.digestFailures.push(new PermanentMailError('MAIL_RECIPIENT_REFUSED'));

    await app.tickAt(morningOf(16));
    expect(await app.deliveryOf(ana)).toMatchObject({ state: 'FAILED', failedDays: 1 });
    await app.tickAt(after(morningOf(16), 30));
    expect(app.emailsTo(ana)).toEqual([]); // a permanent refusal is not tried again that day

    app.clock.set(updateOf(17));
    await app.property('N2');
    await app.completedImport(17);
    await app.tickAt(morningOf(17));

    const [message] = app.emailsTo(ana);
    expect(message?.subject).toBe('Seu resumo de imóveis de 17/01/2099');
    expect(app.codesIn(message?.text ?? '').sort()).toEqual(['F1', 'N1', 'N2']);
    expect(await app.deliveryOf(ana)).toMatchObject({ state: 'DONE', failedDays: 0 });
  });

  describe('an account that fails day after day (owner, 2026-12-25)', () => {
    const refuse = () =>
      app.mailbox.digestFailures.push(new PermanentMailError('MAIL_RECIPIENT_REFUSED'));
    /** A day's update with a property listed for the first time, then the job. */
    async function day(number: number, code: string, { failing = true } = {}) {
      app.clock.set(updateOf(number));
      await app.property(code);
      await app.collection('propertychanges').insertOne({
        propertyCode: code,
        importRunId: new Types.ObjectId(),
        source: 'LIST',
        type: 'NEW',
        relevant: true,
        field: 'available',
        oldValue: null,
        newValue: true,
        createdAt: updateOf(number),
      });
      await app.completedImport(number);
      if (failing) refuse();
      await app.tickAt(morningOf(number));
    }
    const failDays = async (from: number, to: number) => {
      for (let number = from; number <= to; number += 1) await day(number, `N${number}`);
    };

    it('6 failed days keep everything, and a success tells it all and resets the count', async () => {
      const { ana } = await followed();
      await failDays(16, 21);
      expect(await app.deliveryOf(ana)).toMatchObject({ failedDays: 6, cutoffAt: morningOf(15) });

      await day(22, 'N22', { failing: false });

      expect(app.codesIn(app.emailsTo(ana)[0]?.text ?? '').sort()).toEqual(
        ['N16', 'N17', 'N18', 'N19', 'N20', 'N21', 'N22'].sort(),
      );
      expect(await app.deliveryOf(ana)).toMatchObject({ state: 'DONE', failedDays: 0 });
    });

    it('the 7th drops what was kept; each day after holds that day’s news only', async () => {
      const { ana, filterId } = await followed();
      await failDays(16, 22);

      expect(await app.deliveryOf(ana)).toMatchObject({
        state: 'FAILED',
        failedDays: 7,
        cutoffAt: updateOf(22),
      });
      expect((await memoryOf(filterId))?.['knownCodes']).toContain('N22');

      await day(23, 'N23');
      expect(await app.deliveryOf(ana)).toMatchObject({ failedDays: 8, cutoffAt: updateOf(23) });
      await day(24, 'N24', { failing: false });

      expect(app.codesIn(app.emailsTo(ana)[0]?.text ?? '')).toEqual(['N24']);
      expect(await app.deliveryOf(ana)).toMatchObject({ state: 'DONE', failedDays: 0 });
    });

    it('BR-008-40: a day with nothing to send resets the count', async () => {
      const { ana } = await followed();
      const update = async (number: number, { failing = false } = {}) => {
        await app.completedImport(number);
        if (failing) refuse();
        await app.tickAt(morningOf(number));
      };
      await app.priceDrop('F1', updateOf(16));
      for (let number = 16; number <= 21; number += 1) await update(number, { failing: true });
      expect(await app.deliveryOf(ana)).toMatchObject({ state: 'FAILED', failedDays: 6 });

      // The price is back where it was, so the kept drop is no news any more.
      await app.collection('propertychanges').insertOne({
        propertyCode: 'F1',
        importRunId: new Types.ObjectId(),
        source: 'LIST',
        type: 'PRICE_RAISED',
        relevant: false,
        field: 'currentMinimumPrice',
        oldValue: '150000.00',
        newValue: '200000.00',
        createdAt: updateOf(22),
      });
      await update(22);
      expect(app.emailsTo(ana)).toEqual([]);
      expect(await app.deliveryOf(ana)).toMatchObject({ outcome: 'EMPTY', failedDays: 0 });

      // A failure now is the 1st in a row, not the 7th: what it held is still kept.
      await day(23, 'N23');
      expect(await app.deliveryOf(ana)).toMatchObject({ failedDays: 1, cutoffAt: updateOf(22) });
      await day(24, 'N24', { failing: false });
      expect(app.codesIn(app.emailsTo(ana)[0]?.text ?? '').sort()).toEqual(['N23', 'N24']);
    });

    it('dropped while nothing could be composed: the memory catches up, telling nothing old', async () => {
      const { ana, filterId } = await followed();
      const composer = app.harness.moduleRef.get(DigestComposer);
      // A composition that cannot succeed, given up at once.
      const failing = vi
        .spyOn(composer, 'compose')
        .mockRejectedValue(new PermanentMailError('MAIL_RECIPIENT_REFUSED'));
      app.clock.set(updateOf(16));
      await app.property('U16'); // nothing dates it
      for (let number = 16; number <= 22; number += 1) {
        await app.completedImport(number);
        await app.tickAt(morningOf(number));
      }
      expect((await memoryOf(filterId))?.['knownCodes']).not.toContain('U16');
      failing.mockRestore();
      // BR-008-17: a followed property leaves on the day the memory catches up: that is news.
      await leaves('K1', updateOf(23));

      await day(23, 'N23', { failing: false });

      const text = app.emailsTo(ana)[0]?.text ?? '';
      expect(app.codesIn(text)).toEqual(['N23', 'K1']);
      expect(text).toContain('Ficou indisponível');
      expect((await memoryOf(filterId))?.['knownCodes']).toContain('U16');
    });
  });

  it('BR-008-22: an update that completes after midnight is told that day, with its data date', async () => {
    const { ana } = await followed();
    app.clock.set(updateOf(16));
    await app.property('N1');
    // 00:30 in Brasília on the 17th, for the list of the 16th.
    await app.completedImport(16, new Date('2099-01-17T03:30:00.000Z'));

    await app.tickAt(new Date('2099-01-17T03:31:00.000Z'));

    expect(app.emailsTo(ana).map((message) => message.subject)).toEqual([
      'Seu resumo de imóveis de 16/01/2099',
    ]);
    expect(await app.deliveryOf(ana)).toMatchObject({ day: '2099-01-17' });
  });

  it('DL-008-17, BR-008-10: a paused account is told nothing, and only what comes after it is back', async () => {
    const { ana, filterId } = await followed();
    await app
      .collection('users')
      .updateOne({ email: ana.email }, { $set: { status: 'deactivated' } });
    await dayTwo();

    await app.tickAt(morningOf(16));

    expect(app.emailsTo(ana)).toEqual([]);
    expect(await app.deliveryOf(ana)).toMatchObject({
      outcome: 'NOT_ELIGIBLE',
      cutoffAt: updateOf(16),
    });
    expect((await memoryOf(filterId))?.['knownCodes']).toEqual(['F1', 'K1', 'N1']);

    await app.collection('users').updateOne({ email: ana.email }, { $set: { status: 'active' } });
    app.clock.set(updateOf(17));
    await app.property('N2');
    await app.completedImport(17);
    await app.tickAt(morningOf(17));

    expect(app.codesIn(app.emailsTo(ana)[0]?.text ?? '')).toEqual(['N2']);
  });

  it('AC-43, BR-008-09: what happened while the address was unconfirmed is not in the first digest after it is confirmed', async () => {
    const { ana } = await followed();
    const confirmed = (emailVerified: boolean) =>
      app.collection('users').updateOne({ email: ana.email }, { $set: { emailVerified } });
    await confirmed(false);
    await dayTwo();
    await app.tickAt(morningOf(16));
    expect(app.emailsTo(ana)).toEqual([]);

    await confirmed(true);
    app.clock.set(updateOf(17));
    await app.property('N2');
    await app.priceDrop('F1', updateOf(17), '150000.00', '120000.00');
    await app.completedImport(17);
    await app.tickAt(morningOf(17));

    const text = app.emailsTo(ana)[0]?.text ?? '';
    expect(app.codesIn(text)).toEqual(['N2', 'F1']);
    expect(text).toContain('Preço caiu de R$ 150.000,00 para R$ 120.000,00');
  });

  it('AC-20: new properties turned off before the digest: no such section, and each filter keeps its alerts', async () => {
    const { ana, filterId } = await followed();
    const other = await app.alertFilter(ana, ['F1', 'K1'], { name: 'Outro filtro' });
    const filtersOf = () => app.rows('savedfilters', {}, { alertsEnabled: 1, alertsEnabledAt: 1 });
    const before = await filtersOf();
    const preferences = app.harness.moduleRef.get(NotificationPreferencesService, {
      strict: false,
    });
    app.clock.set(new Date('2099-01-16T08:00:00.000Z')); // 05:00 in Brasília

    await preferences.update(
      await anAccessContext(ana.id),
      [{ eventType: 'SAVED_FILTER_NEW_PROPERTIES', channel: 'EMAIL', enabled: false }],
      0,
    );
    await dayTwo();
    await app.tickAt(morningOf(16));

    const text = app.emailsTo(ana)[0]?.text ?? '';
    expect(app.codesIn(text)).toEqual(['F1']);
    expect(text).not.toContain('Novidades no filtro');
    expect(await filtersOf()).toEqual(before);
    expect(before.map((filter) => filter['alertsEnabled'])).toEqual([true, true]);
    // What matched while the kind was off is recorded all the same: it is never told later.
    for (const id of [filterId, other]) {
      expect(await memoryOf(id)).toMatchObject({
        knownCodes: ['F1', 'K1', 'N1'],
        unfollowedCodes: [],
      });
    }
  });

  it('BR-008-06: a preference turned off leaves that section out', async () => {
    const { ana } = await followed();
    await app.collection('notificationpreferences').insertOne({
      userId: new Types.ObjectId(ana.id),
      eventType: 'SAVED_FILTER_NEW_PROPERTIES',
      channel: 'EMAIL',
      enabled: false,
    });
    await dayTwo();

    await app.tickAt(morningOf(16));

    expect(app.codesIn(app.emailsTo(ana)[0]?.text ?? '')).toEqual(['F1']);
  });

  it('BR-008-12: the digest link stops the digest and nothing else, from the next day', async () => {
    const { ana } = await followed();
    await dayTwo();
    await app.tickAt(morningOf(16));
    const token = app.emailsTo(ana)[0]?.unsubscribeUrl?.split('/api/unsubscribe/')[1] ?? '';

    await app.harness.moduleRef.get(UnsubscribeService, { strict: false }).oneClick(token);
    app.clock.set(updateOf(17));
    await app.property('N2');
    await app.completedImport(17);
    await app.tickAt(morningOf(17));

    expect(app.emailsTo(ana)).toHaveLength(1);
    expect(await app.deliveryOf(ana)).toMatchObject({ outcome: 'NOT_ELIGIBLE' });
    const off = await app.rows('notificationpreferences', { enabled: false });
    expect(off.map((row) => row['eventType']).sort()).toEqual([
      'FOLLOWED_PROPERTY_CHANGE',
      'SAVED_FILTER_NEW_PROPERTIES',
    ]);
  });

  it('BR-008-12: without a link to stop it, nothing is sent', async () => {
    const { ana } = await followed();
    await dayTwo();
    const links = app.harness.moduleRef.get(UnsubscribeLinks, { strict: false });
    vi.spyOn(links, 'linksFor').mockReturnValue(undefined);

    await app.tickAt(morningOf(16));

    expect(app.emailsTo(ana)).toEqual([]);
    expect(await app.deliveryOf(ana)).toMatchObject({ state: 'RETRY' });
  });

  it('a closed account is not claimed at all (SPEC-010)', async () => {
    const { ana } = await followed();
    await app.collection('users').updateOne({ email: ana.email }, { $set: { status: 'closed' } });
    await app.collection('digestdeliveries').deleteMany({});
    await dayTwo();

    await app.tickAt(morningOf(16));

    expect(app.emailsTo(ana)).toEqual([]);
    expect(await app.deliveryOf(ana)).toBeUndefined();
  });

  it.each([
    [
      'closed',
      (email: string) =>
        app.collection('users').updateOne({ email }, { $set: { status: 'closed' } }),
    ],
    ['gone', (email: string) => app.collection('users').deleteOne({ email })],
  ])(
    'BR-008-23: an account %s with its retry pending is settled, and the first run ends',
    async (_what, leave) => {
      await app.property('F1');
      const ana = await app.account();
      await app.alertFilter(ana, ['F1']);
      const bia = await app.account();
      await app.favorite(bia, 'F1');
      const auctions = app.harness.moduleRef.get(AuctionsService, { strict: false });
      vi.spyOn(auctions, 'findMatchingCodes').mockRejectedValueOnce(new Error('down'));
      await app.tickAt(morningOf(15));
      expect(await app.deliveryOf(ana)).toMatchObject({ state: 'RETRY' });

      await leave(ana.email);
      await app.tickAt(after(morningOf(15), 6));

      expect(await app.rows('digestruns')).toMatchObject([
        { kind: 'PRIME', finishedAt: after(morningOf(15), 6) },
      ]);
      expect(await app.deliveryOf(ana)).toMatchObject({
        state: 'DONE',
        outcome: 'NOT_ELIGIBLE',
        nextAttemptAt: null,
        claimToken: null,
        leaseUntil: null,
      });
      app.clock.set(updateOf(16));
      await app.priceDrop('F1', updateOf(16));
      await app.completedImport(16);
      await app.tickAt(morningOf(16));
      expect(app.emailsTo(bia)).toHaveLength(1);
    },
  );

  it('BR-008-23: a closed account’s unfinished claim is settled once its lease is over', async () => {
    const { ana } = await followed();
    await dayTwo();
    const connection = app.harness.moduleRef.get<Connection>(getConnectionToken());
    const commit = vi
      .spyOn(connection, 'transaction')
      .mockRejectedValue(new Error('the process died here'));
    await app.tickAt(morningOf(16));
    commit.mockRestore();
    await app.collection('users').updateOne({ email: ana.email }, { $set: { status: 'closed' } });

    // While the lease holds, the row is its holder's.
    const accounts = app.harness.moduleRef.get(DigestAccountService);
    const run = await app.harness.moduleRef.get(DigestRunsRepository).find('2099-01-16', 'SEND');
    if (!run) throw new Error('no run');
    await accounts.deliver(ana.id, run, accounts.changeWindow(null, updateOf(16)));
    expect(await app.deliveryOf(ana)).toMatchObject({ state: 'SENDING' });

    await app.tickAt(after(morningOf(16), 11));

    expect(await app.deliveryOf(ana)).toMatchObject({
      state: 'DONE',
      outcome: 'NOT_ELIGIBLE',
      claimToken: null,
      leaseUntil: null,
    });
    expect(await app.rows('digestruns', { kind: 'SEND' })).toMatchObject([
      { finishedAt: after(morningOf(16), 11) },
    ]);
    expect(app.emailsTo(ana)).toHaveLength(1);
  });

  it('BR-008-24: closing what a first run did not claim leaves a newer run’s rows alone', async () => {
    const [older, first, newer] = [morningOf(14), morningOf(15), morningOf(16)];
    const row = (runUpTo: Date | null) => ({
      userId: new Types.ObjectId(),
      state: 'SENDING',
      outcome: null,
      runUpTo,
      cutoffAt: null,
      claimToken: 'fake-claim',
      leaseUntil: after(newer, 10),
    });
    const [ofNewer, ofOlder, ofNone] = [row(newer), row(older), row(null)];
    await app.collection('digestdeliveries').insertMany([ofNewer, ofOlder, ofNone]);
    const repository = app.harness.moduleRef.get(DigestDeliveriesRepository, { strict: false });

    await expect(repository.closeRestByJob(first)).resolves.toBe(2);

    const stored = async (userId: Types.ObjectId) =>
      (await app.rows('digestdeliveries', { userId }))[0];
    expect(await stored(ofNewer.userId)).toEqual(ofNewer);
    for (const { userId } of [ofOlder, ofNone]) {
      expect(await stored(userId)).toMatchObject({ state: 'DONE', cutoffAt: first });
    }
  });

  it('BR-008-32: the daily quota pauses the run for an hour and counts no attempt', async () => {
    const { ana } = await followed();
    const bia = await app.account();
    await app.favorite(bia, 'F1');
    await dayTwo();
    app.mailbox.digestFailures.push(new TemporaryMailError('MAIL_DAILY_QUOTA'));

    await app.tickAt(morningOf(16));

    expect(app.mailbox.digestEmails).toEqual([]);
    expect(await app.deliveryOf(ana)).toMatchObject({ state: 'RETRY', attempts: 0 });
    expect(await app.deliveryOf(bia)).toBeUndefined();
    await app.tickAt(after(morningOf(16), 59));
    expect(app.mailbox.digestEmails).toEqual([]);

    await app.tickAt(after(morningOf(16), 60));

    expect(app.emailsTo(ana)).toHaveLength(1);
    expect(app.emailsTo(bia)).toHaveLength(1);
  });

  it('AR-03: a run the day ends before it finished is ended and recorded, and covers nothing', async () => {
    const { ana } = await followed();
    await dayTwo();
    app.mailbox.digestFailures.push(new TemporaryMailError('MAIL_DAILY_QUOTA'));
    await app.tickAt(morningOf(16));
    const failures = () => app.rows('jobexecutions', { errorCode: 'DIGEST_INCOMPLETE' });
    expect(await failures()).toEqual([]);

    // No update on the 17th, so no new run: the day alone is over.
    await app.tickAt(morningOf(17));
    await app.tickAt(after(morningOf(17), 1));

    expect(await app.rows('digestruns', { kind: 'SEND' })).toMatchObject([
      { day: '2099-01-16', outcome: 'INCOMPLETE', finishedAt: morningOf(17), lastAccountId: null },
    ]);
    expect(await failures()).toMatchObject([{ jobName: 'daily-digest', status: 'FAILED' }]);
    expect(await app.rows('digestruns', { kind: 'PRIME', outcome: 'SUCCESS' })).toHaveLength(1);
    const runs = app.harness.moduleRef.get(DigestRunsRepository);
    await expect(runs.findCoveredUpTo()).resolves.toEqual(morningOf(15));

    app.clock.set(updateOf(18));
    await app.completedImport(18);
    await app.tickAt(morningOf(18));
    expect(app.codesIn(app.emailsTo(ana)[0]?.text ?? '')).toEqual(['N1', 'F1']);
  });

  it('SC-27: a run that has ended takes no paging position any more', async () => {
    const runs = app.harness.moduleRef.get(DigestRunsRepository);
    await followed();
    await dayTwo();
    app.mailbox.digestFailures.push(new TemporaryMailError('MAIL_DAILY_QUOTA'));
    await app.tickAt(morningOf(16));
    await app.tickAt(morningOf(17));
    const ended = await runs.find('2099-01-16', 'SEND');

    await runs.record(ended?.id ?? '', 'SENT', '0123456789abcdef01234567');

    expect(await app.rows('digestruns', { kind: 'SEND' })).toMatchObject([
      { outcome: 'INCOMPLETE', lastAccountId: null },
    ]);
  });

  it('AR-03, BR-008-24: after the switch was off, a run left unfinished is superseded, not a failure', async () => {
    await followed();
    await dayTwo();
    app.mailbox.digestFailures.push(new TemporaryMailError('MAIL_DAILY_QUOTA'));
    await app.tickAt(morningOf(16));
    await app.restart(false).tickAt(after(morningOf(16), 1));

    await app.restart(true).tickAt(morningOf(17));

    expect(await app.rows('digestruns', { kind: 'SEND' })).toMatchObject([
      { outcome: 'SUPERSEDED' },
    ]);
    expect(await app.rows('jobexecutions', { errorCode: 'DIGEST_INCOMPLETE' })).toEqual([]);
  });

  it('BR-008-32: no turn under the send rate is not an attempt and is not logged', async () => {
    const { ana } = await followed();
    await dayTwo();
    app.mailbox.digestFailures.push(new TemporaryMailError('MAIL_WAIT_EXCEEDED'));

    await app.tickAt(morningOf(16));

    expect(await app.deliveryOf(ana)).toMatchObject({ state: 'RETRY', attempts: 0 });
    expect(await app.rows('notificationlogs')).toEqual([]);
    await app.tickAt(after(morningOf(16), 1));
    expect(app.emailsTo(ana)).toHaveLength(1);
  });

  it('BR-008-17: a property gone from the list for 6 months is forgotten', async () => {
    const { ana, filterId } = await followed();
    await app
      .collection('auctions')
      .updateOne(
        { code: 'K1' },
        { $set: { available: false, listSeenAt: new Date('2098-07-01T00:00:00.000Z') } },
      );
    await dayTwo();

    await app.tickAt(morningOf(16));

    expect((await memoryOf(filterId))?.['knownCodes']).toEqual(['F1', 'N1']);
    expect(app.emailsTo(ana)).toHaveLength(1);
  });

  it('a filter with criteria the search refuses is left out, and keeps what it knew', async () => {
    const { ana } = await followed();
    const badId = await app.alertFilter(ana, ['K1'], {
      name: 'Estranho',
      filters: { state: 'Rio de Janeiro' },
    });
    await dayTwo();

    await app.tickAt(morningOf(16));

    expect(app.emailsTo(ana)[0]?.text).not.toContain('Estranho');
    expect((await memoryOf(badId))?.['knownCodes']).toEqual(['K1']);
  });

  it('BR-008-17: a followed property a later import takes out while a run goes on is told by the next', async () => {
    const { ana, filterId } = await followed();
    await dayTwo();
    // The next import takes K1 out after this update completed, before the account is composed.
    await leaves('K1', after(updateOf(16), 5));
    await app.tickAt(morningOf(16));
    expect(app.codesIn(app.emailsTo(ana)[0]?.text ?? '')).toEqual(['N1', 'F1']);
    expect((await memoryOf(filterId))?.['unfollowedCodes'] ?? []).toEqual([]);

    await app.completedImport(17);
    await app.tickAt(morningOf(17));

    expect(app.codesIn(app.emailsTo(ana)[1]?.text ?? '')).toEqual(['K1']);
    expect((await memoryOf(filterId))?.['unfollowedCodes']).toEqual(['K1']);
  });

  it('BR-008-17: the same while a first run waits for an import: the departure is still told', async () => {
    await app.property('K1');
    const bia = await app.account();
    await app.favorite(bia, 'K1');
    const ana = await app.account();
    await app.alertFilter(ana, ['K1']);
    const importRun = new Types.ObjectId();
    openImportAfterFirstAccount(importRun);
    await app.tickAt(morningOf(15));
    await leaves('K1', after(morningOf(15), 1));
    await app.collection('importruns').deleteOne({ _id: importRun });
    await app.tickAt(after(morningOf(15), 2));
    expect(app.mailbox.digestEmails).toEqual([]);

    await app.completedImport(16);
    await app.tickAt(morningOf(16));

    expect(app.codesIn(app.emailsTo(ana)[0]?.text ?? '')).toEqual(['K1']);
  });

  it('BR-008-24: with the switch on, a server down for days loses nothing', async () => {
    const { ana } = await followed();
    await dayTwo();
    await app.completedImport(26);

    await app.tickAt(morningOf(26));

    expect(app.codesIn(app.emailsTo(ana)[0]?.text ?? '')).toEqual(['N1', 'F1']);
  });

  describe('after the switch was off, start fresh, always', () => {
    const offRows = () => app.rows('digestruns', { kind: 'OFF' });
    const primes = () => app.rows('digestruns', { kind: 'PRIME' });
    const nextUpdate = async (day: number, code: string) => {
      app.clock.set(updateOf(day));
      await app.property(code);
      await app.completedImport(day);
      await app.tickAt(morningOf(day));
    };

    it('many restarts while off leave one note, with the latest instant', async () => {
      await app.restart(false).tickAt(morningOf(15));
      await app.restart(false).tickAt(morningOf(17));
      await app.restart(false).tickAt(morningOf(16));

      expect(await offRows()).toMatchObject([{ upTo: morningOf(17) }]);
    });

    it('a restart with the switch on writes no note and never primes again by itself', async () => {
      const { ana } = await followed();
      const [first] = await primes();

      await app.restart(true).tickAt(morningOf(16));
      await dayTwo();
      await app.restart(true).tickAt(morningOf(16));

      expect(await offRows()).toEqual([]);
      expect(await primes()).toEqual([first]);
      expect(app.emailsTo(ana)).toHaveLength(1);
    });

    it('going off clears the cursor of a run under way', async () => {
      await app.property('F1');
      const ana = await app.account();
      const bia = await app.account();
      await app.favorite(ana, 'F1');
      await app.favorite(bia, 'F1');
      openImportAfterFirstAccount(new Types.ObjectId());
      await app.tickAt(morningOf(15));
      expect(await primes()).toMatchObject([{ lastAccountId: ana.id, finishedAt: null }]);

      await app.restart(false).tickAt(after(morningOf(15), 1));

      expect(await primes()).toMatchObject([{ lastAccountId: null, finishedAt: null }]);
    });

    it('off and on the same day, twice: primed again each time, and only what comes next is told', async () => {
      const { ana, filterId } = await followed();
      await dayTwo();
      await app.tickAt(morningOf(16)); // today's digest went out
      for (const [code, hour] of [
        ['N2', 12],
        ['N3', 14],
      ] as const) {
        const at = (minute: number) => new Date(Date.UTC(2099, 0, 16, hour, minute));
        app.clock.set(at(0));
        await app.property(code);
        await app.restart(false).tickAt(at(1));
        await app.restart(true).tickAt(at(2));

        expect(await app.deliveryOf(ana)).toMatchObject({
          state: 'DONE',
          outcome: 'PRIMED',
          cutoffAt: at(2),
          failedDays: 0,
          day: null,
        });
        expect((await memoryOf(filterId))?.['knownCodes']).toContain(code);
      }
      expect(app.emailsTo(ana)).toHaveLength(1);

      await nextUpdate(17, 'N4');

      expect(app.codesIn(app.emailsTo(ana)[1]?.text ?? '')).toEqual(['N4']);
    });

    it('off and on before the day’s update: that update tells only what came after', async () => {
      const { ana } = await followed();
      app.clock.set(updateOf(16));
      await app.property('N1');
      await app.restart(false).tickAt(new Date('2099-01-16T08:00:00.000Z'));
      await app.restart(true).tickAt(new Date('2099-01-16T09:45:00.000Z'));
      await app.completedImport(16, new Date('2099-01-16T09:50:00.000Z'));
      await app.collection('auctions').insertOne({
        code: 'N2',
        available: true,
        address: { state: 'RN', city: 'NATAL' },
        rounds: [],
      });

      await app.tickAt(morningOf(16));

      expect(app.codesIn(app.emailsTo(ana)[0]?.text ?? '')).toEqual(['N2']);
    });

    it('off and on after days: nothing from the gap is sent', async () => {
      const { ana } = await followed();
      await app.restart(false).tickAt(after(morningOf(15), 1));
      await dayTwo();
      await app.completedImport(19);

      await app.restart(true).tickAt(morningOf(20));

      expect(app.emailsTo(ana)).toEqual([]);
      expect(await app.deliveryOf(ana)).toMatchObject({
        outcome: 'PRIMED',
        cutoffAt: morningOf(20),
      });
      await nextUpdate(21, 'N5');
      expect(app.codesIn(app.emailsTo(ana)[0]?.text ?? '')).toEqual(['N5']);
    });

    it('a retry pending when it went off is closed, never sent', async () => {
      const { ana } = await followed();
      const bia = await app.account();
      await app.favorite(bia, 'F1');
      await dayTwo();
      app.mailbox.digestFailures.push(
        new TemporaryMailError('MAIL_UNAVAILABLE'),
        new TemporaryMailError('MAIL_UNAVAILABLE'),
      );
      await app.tickAt(morningOf(16));
      expect(await app.rows('digestdeliveries', { state: 'RETRY' })).toHaveLength(2);
      // Bia follows nothing any more, so no first run pages that account.
      await app.collection('favorites').deleteMany({ userId: new Types.ObjectId(bia.id) });

      await app.restart(false).tickAt(after(morningOf(16), 1));
      await app.restart(true).tickAt(after(morningOf(16), 2));
      await app.tickAt(after(morningOf(16), 6));

      expect(app.mailbox.digestEmails).toEqual([]);
      for (const who of [ana, bia]) {
        expect(await app.deliveryOf(who)).toMatchObject({
          state: 'DONE',
          cutoffAt: after(morningOf(16), 2),
          failedDays: 0,
          claimToken: null,
          nextAttemptAt: null,
        });
      }
      expect(await app.rows('digestruns', { kind: 'SEND' })).toMatchObject([
        { outcome: 'SUPERSEDED', lastAccountId: null },
      ]);
    });

    it('off during a first run, then on: a new one from the start, for every account', async () => {
      await app.property('F1');
      const ana = await app.account();
      const bia = await app.account();
      await app.favorite(ana, 'F1');
      await app.favorite(bia, 'F1');
      const importRun = new Types.ObjectId();
      openImportAfterFirstAccount(importRun);
      await app.tickAt(morningOf(15));
      await app.collection('importruns').deleteOne({ _id: importRun });

      await app.restart(false).tickAt(after(morningOf(15), 1));
      await app.restart(true).tickAt(after(morningOf(15), 2));

      for (const who of [ana, bia]) {
        expect(await app.deliveryOf(who)).toMatchObject({ cutoffAt: after(morningOf(15), 2) });
      }
      expect(await primes()).toMatchObject([
        { upTo: after(morningOf(15), 2), finishedAt: after(morningOf(15), 2) },
      ]);
    });

    it('an account the first run could not record is told nothing from before it', async () => {
      const { ana, filterId } = await followed();
      await app.restart(false).tickAt(after(morningOf(15), 1));
      app.clock.set(after(morningOf(15), 2));
      await app.property('N0'); // matches while off
      const composer = app.harness.moduleRef.get(DigestComposer);
      const failing = vi.spyOn(composer, 'compose').mockRejectedValue(new Error('down'));
      for (const minute of [3, 8, 23, 83]) {
        await app.restart(true).tickAt(after(morningOf(15), minute));
      }
      expect(await app.deliveryOf(ana)).toMatchObject({ state: 'FAILED', failedDays: 0 });
      failing.mockRestore();
      // Day 16's import lists N1 for the first time, which its change entry says.
      await app.collection('propertychanges').insertOne({
        propertyCode: 'N1',
        importRunId: new Types.ObjectId(),
        source: 'LIST',
        type: 'NEW',
        relevant: true,
        field: 'available',
        oldValue: null,
        newValue: true,
        createdAt: updateOf(16),
      });

      await nextUpdate(16, 'N1');

      expect(app.codesIn(app.emailsTo(ana)[0]?.text ?? '')).toEqual(['N1']);
      expect((await memoryOf(filterId))?.['knownCodes']).toContain('N0');
    });
  });

  it('DL-008-05: what matches at the first run is recorded as known, and never told', async () => {
    const ana = await app.account();
    await app.property('K1');
    const filterId = await app.alertFilter(ana, ['K1']);
    await app.property('N0'); // matches since the alerts were turned on, before the first run

    await app.tickAt(morningOf(15));

    expect((await memoryOf(filterId))?.['knownCodes']).toEqual(['K1', 'N0']);
    app.clock.set(updateOf(16));
    await app.property('N1');
    await app.completedImport(16);
    await app.tickAt(morningOf(16));
    expect(app.codesIn(app.emailsTo(ana)[0]?.text ?? '')).toEqual(['N1']);
  });

  it('nothing from before the first run’s start is told, to an account it did not page', async () => {
    app.clock.set(morningOf(14)); // the follows are older than the first run
    await app.property('F1');
    const ana = await app.account();
    await app.favorite(ana, 'F1', new Date('2099-01-01T12:00:00.000Z'));
    const filterId = await app.alertFilter(ana, []);
    await app.priceDrop('F1', new Date('2099-01-10T12:00:00.000Z'));
    // Closed while the first run goes by, so it is not recorded.
    await app.collection('users').updateOne({ email: ana.email }, { $set: { status: 'closed' } });
    await app.tickAt(morningOf(15));
    expect(await app.deliveryOf(ana)).toBeUndefined();
    await app.collection('users').updateOne({ email: ana.email }, { $set: { status: 'active' } });
    await app.completedImport(16);

    await app.tickAt(morningOf(16));

    expect(app.emailsTo(ana)).toEqual([]);
    expect(await app.deliveryOf(ana)).toMatchObject({ outcome: 'EMPTY' });
    expect((await memoryOf(filterId))?.['knownCodes']).toEqual(['F1']);
  });

  it('the first run stops while an import is open, and goes on after it', async () => {
    await app.property('F1');
    const ana = await app.account();
    const bia = await app.account();
    await app.favorite(ana, 'F1');
    await app.favorite(bia, 'F1');
    const importRun = new Types.ObjectId();
    openImportAfterFirstAccount(importRun);

    await app.tickAt(morningOf(15));
    await app.tickAt(after(morningOf(15), 1));

    expect(await app.deliveryOf(ana)).toMatchObject({ outcome: 'PRIMED' });
    expect(await app.deliveryOf(bia)).toBeUndefined();
    expect(await app.rows('digestruns')).toMatchObject([{ kind: 'PRIME', finishedAt: null }]);

    await app
      .collection('importruns')
      .updateOne(
        { _id: importRun },
        { $set: { outcome: 'SUCCESS', updateCompletedAt: after(morningOf(15), 2) } },
      );
    await app.tickAt(after(morningOf(15), 3));

    expect(await app.deliveryOf(bia)).toMatchObject({ outcome: 'PRIMED', cutoffAt: morningOf(15) });
    expect(app.mailbox.digestEmails).toEqual([]);
  });

  it('the first run waits while an import is open', async () => {
    const ana = await app.account();
    await app.property('F1');
    await app.favorite(ana, 'F1');
    await app.collection('importruns').insertOne({
      brasiliaDate: '2099-01-15',
      startedAt: updateOf(15),
      outcome: 'RUNNING',
      updateCompletedAt: null,
    });

    await app.tickAt(morningOf(15));

    expect(await app.rows('digestruns')).toEqual([]);
    expect(await app.deliveryOf(ana)).toBeUndefined();
  });

  it('a tick with nothing to do records nothing', async () => {
    await followed();
    await app.collection('jobexecutions').deleteMany({});

    await app.tickAt(after(morningOf(15), 1));

    expect(await app.rows('jobexecutions')).toEqual([]);
  });

  it('AR-03: a tick that fails is recorded with a code, and the next one works', async () => {
    const service = app.harness.moduleRef.get(ImportRunService);
    vi.spyOn(service, 'lastCompletedUpdate').mockRejectedValueOnce(new Error('down'));

    await app.tickAt(morningOf(15));
    expect(await app.rows('jobexecutions')).toMatchObject([
      { jobName: 'daily-digest', status: 'FAILED' },
    ]);
    await app.tickAt(after(morningOf(15), 1));
    expect(await app.rows('digestruns')).toHaveLength(1);
  });

  it('AR-35: pages through more accounts than one page holds', async () => {
    await app.property('F1');
    const accounts = [];
    for (let i = 0; i < 53; i += 1) {
      const who = await app.account();
      await app.favorite(who, 'F1');
      accounts.push(who);
    }
    const pages = vi.spyOn(app.harness.moduleRef.get(FavoritesJobReader), 'pageAccountIdsByJob');

    await app.tickAt(morningOf(15));

    expect(pages.mock.calls.length).toBe(2);
    expect(await app.rows('digestdeliveries', { state: 'DONE' })).toHaveLength(53);
  });
});
