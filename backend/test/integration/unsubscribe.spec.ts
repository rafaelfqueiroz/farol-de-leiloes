// Integration: one-click unsubscribe (SPEC-008 BR-008-12, BR-008-37, BR-008-38; issue #8, frames
// F5a-F5e) against a real MongoDB, through the real API. What only the database
// settles: a click turns off the kind it came from and nothing else, nothing public turns it on
// again, reminders are left to their send time, and each change is recorded.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getModelToken } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import request from 'supertest';
import { AuctionsModule } from '../../src/auctions/auctions.module.js';
import { AuctionEntity } from '../../src/auctions/schemas/auction.schema.js';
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
const KEY = 'current-link-signing-value-for-tests-0001';
const OLD_KEY = 'previous-link-signing-value-for-tests-002';
const INVALID = { code: 'UNSUBSCRIBE_LINK_INVALID', context: {} };
const ACTIONS = ['status', 'confirm', 'one-click'] as const;
const DIGEST = ['SAVED_FILTER_NEW_PROPERTIES', 'FOLLOWED_PROPERTY_CHANGE'] as const;
const REMINDER = 'PROPERTY_DATE_REMINDER';

interface StoredRow {
  eventType: string;
  enabled: boolean;
  history?: { enabled: boolean; at: Date; source: string }[];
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

    it('BR-008-12: the link the reminder e-mail carries turns off reminder e-mails and nothing else', async () => {
      const who = await account();
      await scheduleReminder(who);
      app.harness.clock.set(SEND_AT);
      await runScheduler();
      const links = app.harness.mailbox.reminderEmails.find((sent) => sent.email === who.email)
        ?.payload.unsubscribe;
      const token = links?.pageUrl.slice(`${SITE}/avisos/cancelar#`.length) ?? '';
      expect(links?.headerUrl).toBe(`${SITE}/api/unsubscribe/${token}`);

      await call('one-click', token).expect(204);

      expect(await enabled(who)).toEqual([true, true, false]);
      expect(await changes(who, REMINDER)).toEqual([[false, 'ONE_CLICK']]);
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

    it('turned on again before the send time, on the preferences page, the reminder is sent', async () => {
      const who = await account();
      const reminder = await scheduleReminder(who);
      await call('confirm', tokenOf(who, 'reminder')).expect(200);

      await setOnPage(who, REMINDER, true);

      app.harness.clock.set(SEND_AT);
      await runScheduler();
      expect((await reminder())?.state).toBe('SENT');
    });
  });

  describe('the page: status and confirm', () => {
    const status = async (token: string) => (await call('status', token).expect(200)).body;

    it('says only the kind and whether it is off, and changes nothing', async () => {
      const who = await account();
      const token = tokenOf(who, 'digest');

      expect(await status(token)).toEqual({ kind: 'digest', off: false });
      expect(await rows(who)).toEqual({});

      await call('one-click', token).expect(204);
      const before = await rows(who);
      expect(await status(token)).toEqual({ kind: 'digest', off: true });
      expect(await rows(who)).toEqual(before);
    });

    it('confirm turns it off and says the kind alone, twice alike', async () => {
      const who = await account();
      const token = tokenOf(who, 'reminder');

      const first = await call('confirm', token).expect(200);
      const second = await call('confirm', token).expect(200);

      expect(first.body).toEqual({ kind: 'reminder' });
      expect(second.body).toEqual(first.body);
      expect(await changes(who, REMINDER)).toEqual([[false, 'ONE_CLICK']]);
    });

    it('what the preferences page turned off stays so, with no new record', async () => {
      const who = await account();
      await setOnPage(who, 'FOLLOWED_PROPERTY_CHANGE', false);

      await call('confirm', tokenOf(who, 'digest')).expect(200);

      expect(await enabled(who)).toEqual([false, false, true]);
      expect(await changes(who, 'SAVED_FILTER_NEW_PROPERTIES')).toEqual([[false, 'ONE_CLICK']]);
      expect(await changes(who, 'FOLLOWED_PROPERTY_CHANGE')).toEqual([[false, 'PREFERENCES_PAGE']]);
    });
  });

  // Owner decision of 2026-12-25: an unsubscribe link only ever turns its kind of e-mail off.
  describe('BR-008-37: nothing public turns e-mails on', () => {
    it('has no undo route', async () => {
      const who = await account();
      const token = tokenOf(who, 'digest');
      await call('confirm', token).expect(200);

      await request(server()).post('/api/unsubscribe/undo').send({ token }).expect(404);

      expect(await enabled(who)).toEqual([false, false, true]);
    });

    it.each(['digest', 'reminder'] as const)(
      'no route of a %s link gives back what is off',
      async (kind) => {
        const who = await account();
        await call('one-click', tokenOf(who, kind)).expect(204);
        const off = await enabled(who);
        const token = tokenOf(who, kind);

        await call('status', token).expect(200);
        await call('confirm', token).expect(200);
        await call('one-click', token).expect(204);

        expect(await enabled(who)).toEqual(off);
      },
    );
  });

  describe('the record of changes', () => {
    it('records each change with where it came from, a link’s off among the page’s', async () => {
      const who = await account();
      await setOnPage(who, REMINDER, false);
      await setOnPage(who, REMINDER, true);
      const token = tokenOf(who, 'reminder');
      await call('confirm', token).expect(200);
      await call('one-click', token).expect(204);
      await setOnPage(who, REMINDER, true);

      expect(await changes(who, REMINDER)).toEqual([
        [false, 'PREFERENCES_PAGE'],
        [true, 'PREFERENCES_PAGE'],
        [false, 'ONE_CLICK'],
        [true, 'PREFERENCES_PAGE'],
      ]);
      const [first] = (await rows(who))[REMINDER]?.history ?? [];
      expect(Object.keys(first ?? {}).sort()).toEqual(['at', 'enabled', 'source']);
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

    it('SC-27: is in the export', async () => {
      const who = await account();
      await call('one-click', tokenOf(who, 'reminder')).expect(204);
      const factory = accessContextFactory(fakeAccessSources());

      const exported = await app.harness.moduleRef
        .get(NotificationPreferencesPersonalData)
        .collect(await factory.forAccount({ userId: who.id, isAdmin: false }));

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
