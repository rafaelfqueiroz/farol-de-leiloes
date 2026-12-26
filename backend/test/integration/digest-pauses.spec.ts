// Integration (SPEC-008 BR-008-24, DL-008-17, AC-43, AC-44, #8): nothing is kept for a pause, also
// when the digest of a day of the pause fails. Every story: the first run is day 15's; the pause
// starts; day 16's update brings news and its digest fails; the pause ends at noon; day 17's digest
// may tell only what came after. Real MongoDB, fake clock and mailer (TS-06, TS-07).
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Types } from 'mongoose';
import { AuctionsService } from '../../src/auctions/auctions.service.js';
import { PermanentMailError, TemporaryMailError } from '../../src/email/mailer.js';
import { NotificationPreferencesService } from '../../src/notifications/notification-preferences.service.js';
import { SavedFiltersService } from '../../src/saved-filters/saved-filters.service.js';
import { anAccessContext } from '../fakes/fake-access-sources.js';
import {
  createDigestApp,
  type DigestAccount,
  type DigestApp,
  morningOf,
  updateOf,
} from '../support/digest-app.js';
import { useTestDatabase } from '../support/test-database.js';

const MINUTE = 60_000;
const after = (instant: Date, minutes: number) => new Date(instant.getTime() + minutes * MINUTE);
/** Noon in Brasília, hours after that day's digest. */
const noonOf = (day: number) => after(morningOf(day), 5 * 60);

const NEW = 'SAVED_FILTER_NEW_PROPERTIES';
const CHANGES = 'FOLLOWED_PROPERTY_CHANGE';

describe('a pause of the daily digest (integration)', () => {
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

  /** A property Caixa lists on that day, with its change entry. */
  async function listed(code: string, day: number) {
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
      createdAt: updateOf(day),
    });
  }

  /**
   * Day 16's update: N16 is listed, U16 starts matching by data newly collected (no change entry
   * dates it), and both followed properties drop from 200 to 150 thousand.
   */
  async function updateOfDay16() {
    app.clock.set(updateOf(16));
    await listed('N16', 16);
    await app.property('U16');
    await app.priceDrop('F1', updateOf(16));
    await app.priceDrop('K1', updateOf(16));
    await app.completedImport(16);
  }

  /** Day 17's: the same kinds of news (N17, U17), and a drop from 150 to 120 thousand. */
  async function updateOfDay17() {
    app.clock.set(updateOf(17));
    await listed('N17', 17);
    await app.property('U17');
    await app.priceDrop('F1', updateOf(17), '150000.00', '120000.00');
    await app.priceDrop('K1', updateOf(17), '150000.00', '120000.00');
    await app.completedImport(17);
  }

  const refuse = () =>
    app.mailbox.digestFailures.push(new PermanentMailError('MAIL_RECIPIENT_REFUSED'));

  /** The preferences page's own path, at the clock's instant. */
  async function turn(who: DigestAccount, enabled: boolean, ...eventTypes: string[]) {
    const preferences = app.harness.moduleRef.get(NotificationPreferencesService, {
      strict: false,
    });
    await preferences.update(
      await anAccessContext(who.id),
      eventTypes.map((eventType) => ({ eventType, channel: 'EMAIL', enabled })),
    );
  }

  /** No digest can be composed for a day: every attempt of it fails. */
  async function failWhileComposing(day: number) {
    const auctions = app.harness.moduleRef.get(AuctionsService, { strict: false });
    const down = vi.spyOn(auctions, 'findMatchingCodes').mockRejectedValue(new Error('down'));
    for (const minute of [0, 5, 20, 80]) await app.tickAt(after(morningOf(day), minute));
    expect(down).toHaveBeenCalled();
    down.mockRestore();
  }

  const textOf = (who: DigestAccount) => app.emailsTo(who)[0]?.text ?? '';
  const codesOf = (who: DigestAccount) => app.codesIn(textOf(who)).sort();

  it('BR-008-24, AC-44: new properties off, the day’s digest fails, on again: only what matched since is new', async () => {
    const { ana } = await followed();
    await turn(ana, false, NEW);
    await updateOfDay16();
    refuse();
    await app.tickAt(morningOf(16));
    expect(await app.deliveryOf(ana)).toMatchObject({ state: 'FAILED' });

    app.clock.set(noonOf(16));
    await turn(ana, true, NEW);
    await updateOfDay17();
    await app.tickAt(morningOf(17));

    expect(codesOf(ana)).toEqual(['F1', 'K1', 'N17', 'U17']);
    // The other kind was never off: the failed day's changes are told with day 17's.
    expect(textOf(ana).match(/Preço caiu de R\$ 200\.000,00 para R\$ 120\.000,00/g)).toHaveLength(
      2,
    );
  });

  it('BR-008-24, AC-44: followed changes off, the day’s digest fails, on again: only the changes since', async () => {
    const { ana } = await followed();
    await turn(ana, false, CHANGES);
    await updateOfDay16();
    refuse();
    await app.tickAt(morningOf(16));
    expect(await app.deliveryOf(ana)).toMatchObject({ state: 'FAILED' });

    app.clock.set(noonOf(16));
    await turn(ana, true, CHANGES);
    await updateOfDay17();
    await app.tickAt(morningOf(17));

    // The other kind was never off: the failed day's new properties are told with day 17's.
    expect(codesOf(ana)).toEqual(['F1', 'K1', 'N16', 'N17', 'U16', 'U17']);
    expect(textOf(ana)).not.toContain('200.000,00');
    expect(textOf(ana).match(/Preço caiu de R\$ 150\.000,00 para R\$ 120\.000,00/g)).toHaveLength(
      2,
    );
  });

  /** A day's update: N<day> is listed and the favorite P<day> drops from 200 to 150 thousand. */
  async function updateWithBothKinds(day: number) {
    app.clock.set(updateOf(day));
    await listed(`N${day}`, day);
    await app.priceDrop(`P${day}`, updateOf(day));
    await app.completedImport(day);
  }
  /** Primed on day 15: favorites P<day>, known to a filter on RN. */
  async function followingEachDay(...days: number[]) {
    const ana = await app.account();
    const codes = days.map((day) => `P${day}`);
    for (const code of codes) {
      await app.property(code);
      await app.favorite(ana, code);
    }
    await app.alertFilter(ana, codes);
    await app.tickAt(morningOf(15));
    return ana;
  }

  it.each([[NEW], [CHANGES]])(
    'BR-008-24: %s off and on after a day that failed: what happened before the pause is told',
    async (kind) => {
      const ana = await followingEachDay(16, 17);
      await updateWithBothKinds(16);
      refuse();
      await app.tickAt(morningOf(16));
      app.clock.set(noonOf(16));
      await turn(ana, false, kind);
      app.clock.set(after(noonOf(16), 60));
      await turn(ana, true, kind);

      await updateWithBothKinds(17);
      await app.tickAt(morningOf(17));

      expect(codesOf(ana)).toEqual(['N16', 'N17', 'P16', 'P17']);
    },
  );

  it.each([
    [NEW, ['N17', 'N19', 'P16', 'P17', 'P18', 'P19']],
    [CHANGES, ['N16', 'N17', 'N18', 'N19', 'P17', 'P19']],
  ])(
    'BR-008-24: %s paused twice in one kept window: what happened between the pauses is told',
    async (kind, told) => {
      const ana = await followingEachDay(16, 17, 18, 19);
      for (const day of [16, 17, 18]) {
        // Off from the noon before day 16 and day 18 until the noon after.
        app.clock.set(noonOf(day - 1));
        await turn(ana, day === 17, kind);
        await updateWithBothKinds(day);
        refuse();
        await app.tickAt(morningOf(day));
        expect(await app.deliveryOf(ana)).toMatchObject({ state: 'FAILED' });
      }
      app.clock.set(noonOf(18));
      await turn(ana, true, kind);

      await updateWithBothKinds(19);
      await app.tickAt(morningOf(19));

      expect(codesOf(ana)).toEqual(told);
    },
  );

  it('BR-008-06, BR-008-24: listed while new properties were off, changed after: no first match, so nothing with changes off', async () => {
    const ana = await followingEachDay(16);
    await turn(ana, false, NEW);
    await updateWithBothKinds(16);
    refuse();
    await app.tickAt(morningOf(16));
    app.clock.set(noonOf(16));
    await turn(ana, true, NEW);
    await turn(ana, false, CHANGES);

    app.clock.set(updateOf(17));
    await listed('N17', 17);
    await app.priceDrop('N16', updateOf(17));
    await app.completedImport(17);
    await app.tickAt(morningOf(17));

    expect(codesOf(ana)).toEqual(['N17']);
  });

  it('BR-008-24: new properties turned on again before the same day’s retry: the retry holds none', async () => {
    const { ana } = await followed();
    await turn(ana, false, NEW);
    await updateOfDay16();
    app.mailbox.digestFailures.push(new TemporaryMailError('MAIL_UNAVAILABLE'));
    await app.tickAt(morningOf(16));
    expect(await app.deliveryOf(ana)).toMatchObject({ state: 'RETRY' });

    app.clock.set(after(morningOf(16), 2));
    await turn(ana, true, NEW);
    await app.tickAt(after(morningOf(16), 5));

    expect(codesOf(ana)).toEqual(['F1', 'K1']);
  });

  it('BR-008-24, AC-43: a filter’s alerts off, the day’s digest fails, on again: neither kind tells that day', async () => {
    const { ana, filterId } = await followed();
    const filters = app.harness.moduleRef.get(SavedFiltersService, { strict: false });
    const ctx = await anAccessContext(ana.id);
    await filters.setAlerts(ctx, filterId, false);
    await updateOfDay16();
    refuse();
    await app.tickAt(morningOf(16));
    expect(await app.deliveryOf(ana)).toMatchObject({ state: 'FAILED' });

    app.clock.set(noonOf(16));
    await filters.setAlerts(ctx, filterId, true);
    await updateOfDay17();
    await app.tickAt(morningOf(17));

    expect(codesOf(ana)).toEqual(['F1', 'K1', 'N17', 'U17']);
    // K1 is followed by the filter alone; the favorite F1 was never paused.
    expect(textOf(ana).match(/Preço caiu de R\$ 150\.000,00 para R\$ 120\.000,00/g)).toHaveLength(
      1,
    );
    expect(textOf(ana).match(/Preço caiu de R\$ 200\.000,00 para R\$ 120\.000,00/g)).toHaveLength(
      1,
    );
  });

  describe.each([
    [
      'the account deactivated',
      (who: DigestAccount) => setAccount(who, { status: 'deactivated' }),
      (who: DigestAccount) => setAccount(who, { status: 'active' }),
    ],
    [
      'the address unconfirmed',
      (who: DigestAccount) => setAccount(who, { emailVerified: false }),
      (who: DigestAccount) => setAccount(who, { emailVerified: true }),
    ],
    [
      'both kinds off',
      (who: DigestAccount) => turn(who, false, NEW, CHANGES),
      (who: DigestAccount) => turn(who, true, NEW, CHANGES),
    ],
  ])('BR-008-24, AC-43: %s, the day’s digest fails, and the pause ends', (_what, pause, resume) => {
    it('new properties: only what matched since is told', async () => {
      await app.property('K1');
      const ana = await app.account();
      const filterId = await app.alertFilter(ana, ['K1']);
      await app.tickAt(morningOf(15));
      await pause(ana);
      await updateOfDay16();
      await failWhileComposing(16);
      expect(app.emailsTo(ana)).toEqual([]);

      app.clock.set(noonOf(16));
      await resume(ana);
      app.clock.set(updateOf(17));
      await listed('N17', 17);
      await app.completedImport(17);
      await app.tickAt(morningOf(17));

      expect(codesOf(ana)).toEqual(['N17']);
      const [memory] = await app.rows('savedfilteralerts', {
        savedFilterId: new Types.ObjectId(filterId),
      });
      expect((memory?.['knownCodes'] as string[]).sort()).toEqual(['K1', 'N16', 'N17', 'U16']);
    });

    it('followed changes: only the changes since are told', async () => {
      await app.property('F1');
      const ana = await app.account();
      await app.favorite(ana, 'F1');
      // A filter that matches nothing here: it only makes the composition search, and so fail.
      await app.alertFilter(ana, [], { name: 'Nada', filters: { state: 'AC' } });
      await app.tickAt(morningOf(15));
      await pause(ana);
      await updateOfDay16();
      await failWhileComposing(16);
      expect(app.emailsTo(ana)).toEqual([]);

      app.clock.set(noonOf(16));
      await resume(ana);
      await updateOfDay17();
      await app.tickAt(morningOf(17));

      expect(codesOf(ana)).toEqual(['F1']);
      expect(textOf(ana)).toContain('Preço caiu de R$ 150.000,00 para R$ 120.000,00');
    });
  });

  function setAccount(who: DigestAccount, facts: Record<string, unknown>) {
    return app.collection('users').updateOne({ email: who.email }, { $set: facts });
  }
});
