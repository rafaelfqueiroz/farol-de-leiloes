// Integration: one-click unsubscribe (SPEC-008 BR-008-12, BR-008-37, BR-008-38; issue #8, frames
// F5a-F5e) against a real MongoDB, through the real API. What only the database
// settles: a click turns off the kind it came from and nothing else, undo gives back only what that
// link turned off, reminders are left to their send time, and each change is recorded.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getModelToken } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import request from 'supertest';
import { AuctionsModule } from '../../src/auctions/auctions.module.js';
import { AuctionEntity } from '../../src/auctions/schemas/auction.schema.js';
import { NotificationPreferencesRepository } from '../../src/notifications/notification-preferences.repository.js';
import { NotificationPreferencesPersonalData } from '../../src/notifications/notification-preferences.personal-data.js';
import { NotificationPreferenceEntity } from '../../src/notifications/schemas/notification-preference.schema.js';
import { UnsubscribeLinks } from '../../src/notifications/unsubscribe-links.js';
import { sealUnsubscribeToken } from '../../src/notifications/unsubscribe-token.js';
import { UnsubscribeModule } from '../../src/notifications/unsubscribe.module.js';
import type { UnsubscribeKind } from '../../src/notifications/domain/unsubscribe.js';
import { RemindersModule } from '../../src/reminders/reminders.module.js';
import { RemindersScheduler } from '../../src/reminders/reminders.scheduler.js';
import { ReminderEntity } from '../../src/reminders/schemas/reminder.schema.js';
import { UserEntity } from '../../src/users/schemas/user.schema.js';
import { accessContextFactory, fakeAccessSources } from '../fakes/fake-access-sources.js';
import { AUTH_TEST_START } from '../support/auth-test-app.js';
import { waitForIndexes } from '../support/model-indexes.js';
import { useTestDatabase } from '../support/test-database.js';
import {
  createIsolationApp,
  type IsolationApp,
  type TestAccount,
} from '../isolation/support/isolation-app.js';

const CODE = 'UNSUB01';
const DATE = new Date('2099-03-09T13:00:00.000Z'); // 10h00 Brasília
const SEND_AT = new Date('2099-03-08T13:00:00.000Z');
const SITE = 'http://localhost:3001';
const HOUR = 60 * 60 * 1000;
const KEY = 'current-link-signing-value-for-tests-0001';
const OLD_KEY = 'previous-link-signing-value-for-tests-002';
const INVALID = { code: 'UNSUBSCRIBE_LINK_INVALID', context: {} };
const ACTIONS = ['status', 'confirm', 'one-click', 'undo'] as const;
const DIGEST = ['SAVED_FILTER_NEW_PROPERTIES', 'FOLLOWED_PROPERTY_CHANGE'] as const;
const REMINDER = 'PROPERTY_DATE_REMINDER';

interface StoredRow {
  eventType: string;
  enabled: boolean;
  history?: { enabled: boolean; at: Date; source: string; link?: string }[];
}

describe('one-click unsubscribe (integration)', () => {
  const db = useTestDatabase();
  let app: IsolationApp;
  let preferences: Model<NotificationPreferenceEntity>;
  let reminders: Model<ReminderEntity>;
  let users: Model<UserEntity>;
  let auctionId: Types.ObjectId;
  let counter = 0;

  const account = () => app.signUp(`link-${(counter += 1)}`);
  const server = () => app.harness.app.getHttpServer() as Parameters<typeof request>[0];
  /** A request as a mail program or a browser with no session sends it. */
  const call = (action: (typeof ACTIONS)[number], token: string) =>
    request(server()).post(`/api/unsubscribe/${action}`).send({ token });
  const tokenOf = (who: TestAccount, kind: UnsubscribeKind): string => {
    const links = app.harness.moduleRef.get(UnsubscribeLinks).linksFor(who.id, kind);
    if (!links) throw new Error('no link key is set');
    return links.pageUrl.slice(`${SITE}/avisos/cancelar#`.length);
  };
  const rows = async (who: TestAccount): Promise<Record<string, StoredRow>> => {
    const found = await preferences.collection
      .find<StoredRow>({ userId: new Types.ObjectId(who.id) })
      .toArray();
    return Object.fromEntries(found.map((row) => [row.eventType, row]));
  };
  const enabled = async (who: TestAccount) => {
    const stored = await rows(who);
    return [...DIGEST, REMINDER].map((type) => stored[type]?.enabled ?? true);
  };
  const changes = async (who: TestAccount, eventType: string) =>
    ((await rows(who))[eventType]?.history ?? []).map(({ enabled, source }) => [enabled, source]);
  const setOnPage = (who: TestAccount, eventType: string, value: boolean) =>
    app
      .as(who)
      .put('/api/notifications/preferences')
      .send({ preferences: [{ eventType, channel: 'EMAIL', enabled: value }] })
      .expect(200);
  const scheduleReminder = async (who: TestAccount) => {
    const row = await reminders.collection.insertOne({
      userId: new Types.ObjectId(who.id),
      auction: auctionId,
      auctionCode: CODE,
      roundLabel: '2º Leilão',
      dateAt: DATE,
      leadMinutes: 1440,
      sendAt: SEND_AT,
      state: 'SCHEDULED',
      cancelReason: null,
      sentAt: null,
      attempts: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as never);
    return () => reminders.findById(row.insertedId).lean();
  };
  const runScheduler = () => app.harness.moduleRef.get(RemindersScheduler).processReminders();

  beforeAll(async () => {
    app = await createIsolationApp(db, [AuctionsModule, RemindersModule, UnsubscribeModule], {
      REMINDERS_ENABLED: 'true',
      UNSUBSCRIBE_SECRET: KEY,
      UNSUBSCRIBE_PREVIOUS_SECRET: OLD_KEY,
    });
    const get = <T>(name: string) => app.harness.moduleRef.get<Model<T>>(getModelToken(name));
    preferences = get<NotificationPreferenceEntity>(NotificationPreferenceEntity.name);
    reminders = get<ReminderEntity>(ReminderEntity.name);
    users = get<UserEntity>(UserEntity.name);
    await Promise.all([waitForIndexes(preferences), waitForIndexes(reminders)]);
    auctionId = (
      await get<AuctionEntity>(AuctionEntity.name).collection.insertOne({
        code: CODE,
        available: true,
        rounds: [{ label: '2º Leilão', date: DATE, minimumPrice: null }],
        updatedAt: new Date('2999-01-01T00:00:00.000Z'),
      } as never)
    ).insertedId;
  });

  beforeEach(async () => {
    app.harness.clock.set(AUTH_TEST_START);
    await reminders.deleteMany({});
    app.harness.mailbox.reminderEmails.length = 0;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('what one click turns off', () => {
    it('a digest link turns off both digest events and nothing else, without a session', async () => {
      const who = await account();
      const token = tokenOf(who, 'digest');

      const answer = await call('one-click', token).expect(204);

      expect(answer.headers['set-cookie']).toBeUndefined();
      expect(await enabled(who)).toEqual([false, false, true]);
      for (const type of DIGEST) {
        expect(await changes(who, type)).toEqual([[false, 'ONE_CLICK']]);
        expect((await rows(who))[type]?.history?.[0]?.at).toEqual(AUTH_TEST_START);
      }
    });

    it('answers the same when it is repeated, and records nothing more', async () => {
      const who = await account();
      const token = tokenOf(who, 'digest');
      await call('one-click', token).expect(204);

      await call('one-click', token).expect(204);

      for (const type of DIGEST) {
        expect(await changes(who, type)).toEqual([[false, 'ONE_CLICK']]);
      }
    });

    it('posts at once from one mailbox many times and keeps one change each', async () => {
      const who = await account();
      const token = tokenOf(who, 'digest');

      await Promise.all(Array.from({ length: 8 }, () => call('one-click', token).expect(204)));

      for (const type of DIGEST) {
        expect(await changes(who, type)).toEqual([[false, 'ONE_CLICK']]);
      }
      expect(await preferences.countDocuments({ userId: new Types.ObjectId(who.id) })).toBe(2);
    });

    it('BR-008-38: a reminder link leaves scheduled reminders until their send time', async () => {
      const who = await account();
      const reminder = await scheduleReminder(who);

      await call('one-click', tokenOf(who, 'reminder')).expect(204);

      expect(await enabled(who)).toEqual([true, true, false]);
      expect((await reminder())?.state).toBe('SCHEDULED');
      app.harness.clock.set(SEND_AT);
      await runScheduler();
      expect(await reminder()).toMatchObject({
        state: 'CANCELLED',
        cancelReason: 'REMINDER_EMAILS_OFF',
      });
      expect(app.harness.mailbox.reminderEmails).toHaveLength(0);
    });

    it('undo before the send time keeps the reminder, which is then sent', async () => {
      const who = await account();
      const reminder = await scheduleReminder(who);
      const token = tokenOf(who, 'reminder');
      await call('confirm', token).expect(200);

      const undone = await call('undo', token).expect(200);

      expect(undone.body).toEqual({ kind: 'reminder', off: false });
      app.harness.clock.set(SEND_AT);
      await runScheduler();
      expect((await reminder())?.state).toBe('SENT');
    });
  });

  describe('the page: status, confirm and undo', () => {
    it('says only the kind and whether it is off, and changes nothing', async () => {
      const who = await account();
      const token = tokenOf(who, 'digest');

      const before = await call('status', token).expect(200);

      expect(before.body).toEqual({ kind: 'digest', off: false, undoable: false });
      expect(await rows(who)).toEqual({});
      await call('one-click', token).expect(204);
      expect((await call('status', token).expect(200)).body).toEqual({
        kind: 'digest',
        off: true,
        undoable: true,
      });
    });

    it('confirm turns it off and says undo can give it back, twice alike', async () => {
      const who = await account();
      const token = tokenOf(who, 'reminder');

      const first = await call('confirm', token).expect(200);
      const second = await call('confirm', token).expect(200);

      expect(first.body).toEqual({ kind: 'reminder', undoable: true });
      expect(second.body).toEqual(first.body);
      expect(await changes(who, REMINDER)).toEqual([[false, 'ONE_CLICK']]);
    });

    it('confirm on what another link turned off offers no undo, and undo changes nothing', async () => {
      const who = await account();
      await call('one-click', tokenOf(who, 'digest')).expect(204);
      const other = tokenOf(who, 'digest');

      expect((await call('confirm', other).expect(200)).body).toEqual({
        kind: 'digest',
        undoable: false,
      });
      expect((await call('undo', other).expect(200)).body).toEqual({ kind: 'digest', off: true });
      expect(await enabled(who)).toEqual([false, false, true]);
    });

    it('undo gives back only what this link turned off, and is recorded once', async () => {
      const who = await account();
      await setOnPage(who, 'FOLLOWED_PROPERTY_CHANGE', false);
      const token = tokenOf(who, 'digest');
      await call('confirm', token).expect(200);

      const undone = await call('undo', token).expect(200);
      await call('undo', token).expect(200);

      expect(undone.body).toEqual({ kind: 'digest', off: false });
      expect(await enabled(who)).toEqual([true, false, true]);
      expect(await changes(who, 'SAVED_FILTER_NEW_PROPERTIES')).toEqual([
        [false, 'ONE_CLICK'],
        [true, 'ONE_CLICK'],
      ]);
      // already off on the page: the link's click is recorded after it, and its undo leaves it off
      expect(await changes(who, 'FOLLOWED_PROPERTY_CHANGE')).toEqual([
        [false, 'PREFERENCES_PAGE'],
        [false, 'ONE_CLICK'],
      ]);
    });

    it('a later off on the preferences page takes the link’s undo away', async () => {
      const who = await account();
      const token = tokenOf(who, 'reminder');
      await call('confirm', token).expect(200);
      await setOnPage(who, REMINDER, false);

      const undone = await call('undo', token).expect(200);

      expect(undone.body).toEqual({ kind: 'reminder', off: true });
      expect(await changes(who, REMINDER)).toEqual([
        [false, 'ONE_CLICK'],
        [false, 'PREFERENCES_PAGE'],
      ]);
    });

    it('a later off by another link takes the older one’s undo away, and has none itself', async () => {
      const who = await account();
      const older = tokenOf(who, 'digest');
      const newer = tokenOf(who, 'digest');
      await call('confirm', older).expect(200);

      expect((await call('confirm', newer).expect(200)).body).toEqual({
        kind: 'digest',
        undoable: false,
      });

      expect((await call('undo', older).expect(200)).body).toEqual({ kind: 'digest', off: true });
      expect((await call('undo', newer).expect(200)).body).toEqual({ kind: 'digest', off: true });
      expect(await enabled(who)).toEqual([false, false, true]);
    });

    it('a link clicked again after a later off does not get its undo back', async () => {
      const who = await account();
      const token = tokenOf(who, 'reminder');
      await call('confirm', token).expect(200);
      await setOnPage(who, REMINDER, false);

      const again = await call('confirm', token).expect(200);

      expect(again.body).toEqual({ kind: 'reminder', undoable: false });
      expect((await call('undo', token).expect(200)).body).toEqual({ kind: 'reminder', off: true });
    });

    it('undo never overrides a later choice made on the preferences page', async () => {
      const who = await account();
      const token = tokenOf(who, 'reminder');
      await call('confirm', token).expect(200);
      await setOnPage(who, REMINDER, true);
      await setOnPage(who, REMINDER, false);

      const undone = await call('undo', token).expect(200);

      expect(undone.body).toEqual({ kind: 'reminder', off: true });
      expect(await enabled(who)).toEqual([true, true, false]);
    });
  });

  describe('BR-008-37: the 24 hours of undo', () => {
    const off = async () => {
      const who = await account();
      const token = tokenOf(who, 'reminder');
      await call('confirm', token).expect(200);
      return { who, token };
    };

    it('gives it back just inside 24 hours', async () => {
      const { who, token } = await off();
      app.harness.clock.advance(24 * HOUR - 1);

      expect((await call('undo', token).expect(200)).body).toEqual({
        kind: 'reminder',
        off: false,
      });
      expect(await enabled(who)).toEqual([true, true, true]);
    });

    it('gives nothing back at 24 hours, and says it is off with no undo', async () => {
      const { who, token } = await off();
      app.harness.clock.advance(24 * HOUR);

      expect((await call('undo', token).expect(200)).body).toEqual({
        kind: 'reminder',
        off: true,
      });
      expect((await call('confirm', token).expect(200)).body).toEqual({
        kind: 'reminder',
        undoable: false,
      });
      expect(await enabled(who)).toEqual([true, true, false]);
    });

    it('a repeat by the same link while off does not start the 24 hours again', async () => {
      const { who, token } = await off();
      app.harness.clock.advance(23 * HOUR);
      await call('one-click', token).expect(204);
      await call('confirm', token).expect(200);

      app.harness.clock.advance(HOUR);

      expect((await call('undo', token).expect(200)).body).toEqual({
        kind: 'reminder',
        off: true,
      });
      expect((await rows(who))[REMINDER]?.history?.map((entry) => entry.at)).toEqual([
        AUTH_TEST_START,
      ]);
    });

    it('turning off still works long after, and that off can be given back', async () => {
      const { who, token } = await off();
      await setOnPage(who, REMINDER, true);
      app.harness.clock.advance(100 * 24 * HOUR);

      expect((await call('confirm', token).expect(200)).body).toEqual({
        kind: 'reminder',
        undoable: true,
      });
      expect(await enabled(who)).toEqual([true, true, false]);
    });

    it('the write itself keeps to the 24 hours', async () => {
      const { who } = await off();
      const link = (await rows(who))[REMINDER]?.history?.[0]?.link ?? '';

      await app.harness.moduleRef
        .get(NotificationPreferencesRepository)
        .restoreByUnsubscribeLink(who.id, [REMINDER], {
          at: new Date(AUTH_TEST_START.getTime() + 24 * HOUR),
          link,
        });

      expect(await enabled(who)).toEqual([true, true, false]);
    });
  });

  // Owner decision of 2026-12-25: a link reopened within 24 hours of its own off can still undo it.
  describe('BR-008-37: what a reopened link says', () => {
    const status = async (token: string) => (await call('status', token).expect(200)).body;

    it('after the mail program’s one-click: off, and it can still be undone; asking changes nothing', async () => {
      const who = await account();
      const token = tokenOf(who, 'reminder');
      await call('one-click', token).expect(204);
      const before = await rows(who);

      const answer = await status(token);

      // the kind and the two flags, nothing of the person and no count
      expect(answer).toEqual({ kind: 'reminder', off: true, undoable: true });
      expect(await rows(who)).toEqual(before);
      expect((await call('undo', token).expect(200)).body).toEqual({
        kind: 'reminder',
        off: false,
      });
    });

    it('can be undone just inside 24 hours, and no longer at 24 hours', async () => {
      const who = await account();
      const token = tokenOf(who, 'digest');
      await call('one-click', token).expect(204);

      app.harness.clock.advance(24 * HOUR - 1);
      expect(await status(token)).toEqual({ kind: 'digest', off: true, undoable: true });

      app.harness.clock.advance(1);
      expect(await status(token)).toEqual({ kind: 'digest', off: true, undoable: false });
    });

    it('cannot after a later off on the preferences page', async () => {
      const who = await account();
      const token = tokenOf(who, 'reminder');
      await call('confirm', token).expect(200);
      await setOnPage(who, REMINDER, false);

      expect(await status(token)).toEqual({ kind: 'reminder', off: true, undoable: false });
    });

    it('cannot after a later off by another link, and neither can that one', async () => {
      const who = await account();
      const older = tokenOf(who, 'digest');
      const newer = tokenOf(who, 'digest');
      await call('one-click', older).expect(204);
      await call('one-click', newer).expect(204);

      expect(await status(older)).toEqual({ kind: 'digest', off: true, undoable: false });
      expect(await status(newer)).toEqual({ kind: 'digest', off: true, undoable: false });
    });
  });

  describe('the write of undo (BR-008-37)', () => {
    it('turns on only for the link that turned it off', async () => {
      const who = await account();
      await call('confirm', tokenOf(who, 'reminder')).expect(200);
      const repository = app.harness.moduleRef.get(NotificationPreferencesRepository);
      const restore = (link: string) =>
        repository.restoreByUnsubscribeLink(who.id, [REMINDER], { at: AUTH_TEST_START, link });

      await restore('the-id-of-another-link');
      expect(await enabled(who)).toEqual([true, true, false]);

      // the same write with its own link does turn it on, so the line above was the link's doing
      await restore((await rows(who))[REMINDER]?.history?.[0]?.link ?? '');
      expect(await enabled(who)).toEqual([true, true, true]);
    });
  });

  describe('the record of changes', () => {
    it('AR-15: one link turned off and on again and again keeps one entry of each, and no other leaves', async () => {
      const who = await account();
      await setOnPage(who, REMINDER, false);
      await setOnPage(who, REMINDER, true);
      const token = tokenOf(who, 'reminder');

      for (let round = 0; round < 10; round += 1) {
        await call('confirm', token).expect(200);
        await call('undo', token).expect(200);
      }

      expect(await changes(who, REMINDER)).toEqual([
        [false, 'PREFERENCES_PAGE'],
        [true, 'PREFERENCES_PAGE'],
        [false, 'ONE_CLICK'],
        [true, 'ONE_CLICK'],
      ]);
    });

    it('keeps a preferences-page change only when the value changes', async () => {
      const who = await account();

      await setOnPage(who, REMINDER, true); // already on by default
      await setOnPage(who, REMINDER, false);
      await setOnPage(who, REMINDER, false);
      await setOnPage(who, REMINDER, true);

      expect(await changes(who, REMINDER)).toEqual([
        [false, 'PREFERENCES_PAGE'],
        [true, 'PREFERENCES_PAGE'],
      ]);
    });

    it('AR-15: keeps at most 20 changes of one preference, the oldest leaving first', async () => {
      const who = await account();
      for (let index = 0; index < 23; index += 1) await setOnPage(who, REMINDER, index % 2 === 1);

      const kept = await changes(who, REMINDER);

      expect(kept).toHaveLength(20);
      expect(kept[kept.length - 1]).toEqual([false, 'PREFERENCES_PAGE']);
    });

    it('SC-27: is in the export, without the link ids', async () => {
      const who = await account();
      await call('one-click', tokenOf(who, 'reminder')).expect(204);
      const factory = accessContextFactory(fakeAccessSources());

      const exported = await app.harness.moduleRef
        .get(NotificationPreferencesPersonalData)
        .collect(await factory.forAccount({ userId: who.id, isAdmin: false }));

      const link = (await rows(who))[REMINDER]?.history?.[0]?.link;
      expect(link).toBeDefined();
      expect(JSON.stringify(exported)).not.toContain(link);
      expect(exported).toMatchObject({
        items: [
          {
            eventType: REMINDER,
            enabled: false,
            history: [{ enabled: false, at: AUTH_TEST_START, source: 'ONE_CLICK' }],
          },
        ],
      });
    });
  });

  describe('SC-05: every link that is not good gets one answer', () => {
    const eachAction = async (token: string) => {
      for (const action of ACTIONS) {
        const answer = await call(action, token);
        expect(answer.status, action).toBe(404);
        expect(answer.body, action).toEqual(INVALID);
      }
    };

    it('a made-up one, a changed one and one sealed with another key', async () => {
      const who = await account();
      const token = tokenOf(who, 'digest');
      const last = token.endsWith('A') ? 'B' : 'A';

      await eachAction('made-up');
      await eachAction(token.slice(0, -1) + last);
      await eachAction(sealUnsubscribeToken(`${KEY}-another`, who.id, 'digest'));
      expect(await rows(who)).toEqual({});
    });

    it('one of an account that does not exist or is closed', async () => {
      const who = await account();
      await users.collection.updateOne(
        { _id: new Types.ObjectId(who.id) },
        { $set: { status: 'closed' } },
      );

      await eachAction(tokenOf(who, 'digest'));
      await eachAction(sealUnsubscribeToken(KEY, '64b7f00000000000000ffff1', 'digest'));
      expect(await rows(who)).toEqual({});
      expect(
        await preferences.countDocuments({
          userId: new Types.ObjectId('64b7f00000000000000ffff1'),
        }),
      ).toBe(0);
    });

    it('a deactivated account can still stop its e-mails', async () => {
      const who = await account();
      await users.collection.updateOne(
        { _id: new Types.ObjectId(who.id) },
        { $set: { status: 'deactivated' } },
      );

      await call('one-click', tokenOf(who, 'digest')).expect(204);

      expect(await enabled(who)).toEqual([false, false, true]);
    });

    it('SC-16: a link sealed with the previous key still works', async () => {
      const who = await account();

      await call('one-click', sealUnsubscribeToken(OLD_KEY, who.id, 'reminder')).expect(204);

      expect(await enabled(who)).toEqual([true, true, false]);
    });

    it('a request with no token is a malformed request', async () => {
      const answer = await request(server()).post('/api/unsubscribe/status').send({}).expect(400);

      expect(answer.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    });

    it('GET changes nothing: the API has no route for it', async () => {
      const who = await account();
      const token = tokenOf(who, 'digest');

      for (const action of ACTIONS) {
        await request(server()).get(`/api/unsubscribe/${action}?token=${token}`).expect(404);
      }
      expect(await rows(who)).toEqual({});
    });
  });
});
