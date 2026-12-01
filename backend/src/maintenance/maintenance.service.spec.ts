// SPEC-003 BR-003-03 through the service: the Clock sets announcedAt, validation, the cache and
// removal, against a hand-written fake store (TS-03) and a fake clock (TS-06).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import { DomainError } from '../common/errors/domain-error.js';
import { announcedInTime } from './domain/maintenance-window.js';
import {
  MAX_MESSAGE_LENGTH,
  MaintenanceService,
  UPCOMING_CACHE_TTL_MS,
  UPCOMING_JOIN_MAX_AGE_MS,
} from './maintenance.service.js';
import { FakeClock, HOUR, DAY } from '../../test/fakes/fake-clock.js';
import { InMemoryMaintenanceStore } from '../../test/fakes/in-memory-maintenance-store.js';

const NOW = new Date('2026-03-01T12:00:00.000Z');
const ADMIN_ID = '64b7f0000000000000000001';

describe('MaintenanceService', () => {
  let clock: FakeClock;
  let store: InMemoryMaintenanceStore;
  let service: MaintenanceService;

  beforeEach(() => {
    clock = new FakeClock(NOW);
    store = new InMemoryMaintenanceStore();
    service = new MaintenanceService(store, clock);
    vi.restoreAllMocks();
  });

  const window = (startsInHours: number, durationHours = 2, message = 'Manutenção programada') => ({
    startsAt: new Date(NOW.getTime() + startsInHours * HOUR).toISOString(),
    endsAt: new Date(NOW.getTime() + (startsInHours + durationHours) * HOUR).toISOString(),
    message,
  });

  async function failure(promise: Promise<unknown>): Promise<DomainError> {
    return promise.then(
      () => {
        throw new Error('expected a DomainError');
      },
      (error: unknown) => error as DomainError,
    );
  }

  describe('create', () => {
    it('BR-003-03: sets announcedAt from the Clock and the creator from the admin', async () => {
      const created = await service.create(window(72), ADMIN_ID);

      expect(created.announcedAt).toEqual(NOW);
      expect(created.createdBy).toBe(ADMIN_ID);
      expect(announcedInTime(created)).toBe(true); // 72 h >= 48 h
    });

    it('BR-003-03 / DL-003-03: accepts 47 h notice but it is not announced in time', async () => {
      const created = await service.create(window(47), ADMIN_ID);
      expect(announcedInTime(created)).toBe(false);
    });

    it('BR-003-03: 48 h notice exactly is announced in time', async () => {
      const created = await service.create(window(48), ADMIN_ID);
      expect(announcedInTime(created)).toBe(true);
    });

    it('trims the message', async () => {
      const created = await service.create(window(72, 2, '  Manutenção  '), ADMIN_ID);
      expect(created.message).toBe('Manutenção');
    });

    it('AR-23: reads an instant without an offset as Brasília time', async () => {
      const created = await service.create(
        { startsAt: '2026-03-10T02:00', endsAt: '2026-03-10T04:00', message: 'Manutenção' },
        ADMIN_ID,
      );
      // Brasília is UTC-3: 02:00 -> 05:00Z
      expect(created.startsAt).toEqual(new Date('2026-03-10T05:00:00.000Z'));
      expect(created.endsAt).toEqual(new Date('2026-03-10T07:00:00.000Z'));
    });

    it('refuses a start in the past, naming the field only', async () => {
      const error = await failure(service.create(window(-1), ADMIN_ID));
      expect(error.code).toBe('VALIDATION_FAILED');
      expect(error.context).toEqual({ fields: ['startsAt'] });
      expect(store.records).toEqual([]);
    });

    it('refuses an end that is not after the start', async () => {
      const error = await failure(service.create(window(72, 0), ADMIN_ID));
      expect(error.context).toEqual({ fields: ['endsAt'] });
    });

    it('refuses an empty message', async () => {
      const error = await failure(service.create(window(72, 2, '   '), ADMIN_ID));
      expect(error.context).toEqual({ fields: ['message'] });
    });

    it('refuses a message over the cap and accepts one at the cap', async () => {
      const error = await failure(
        service.create(window(72, 2, 'a'.repeat(MAX_MESSAGE_LENGTH + 1)), ADMIN_ID),
      );
      expect(error.context).toEqual({ fields: ['message'] });
      await expect(
        service.create(window(72, 2, 'a'.repeat(MAX_MESSAGE_LENGTH)), ADMIN_ID),
      ).resolves.toBeDefined();
    });

    it('AR-46 / SC-15: logs the window id only, never the admin account id or the message', async () => {
      const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
      const created = await service.create(window(72, 2, 'Texto do aviso'), ADMIN_ID);
      expect(log).toHaveBeenCalledTimes(1);
      const line = String(log.mock.calls[0]?.[0]);
      expect(line).toContain(created.id);
      expect(line).not.toContain('Texto do aviso');
      // Absent from every argument of every log call, whatever the level.
      for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) {
        const spy = level === 'log' ? log : vi.spyOn(Logger.prototype, level);
        expect(JSON.stringify(spy.mock.calls)).not.toContain(ADMIN_ID);
      }
    });

    it('AR-46 / SC-15: logs the window id only when a window is removed', async () => {
      const created = await service.create(window(72), ADMIN_ID);
      const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
      await service.remove(created.id);
      expect(JSON.stringify(log.mock.calls)).toContain(created.id);
      expect(JSON.stringify(log.mock.calls)).not.toContain(ADMIN_ID);
    });
  });

  describe('upcoming', () => {
    it('lists windows in progress or starting within 14 days, soonest first', async () => {
      await service.create(window(24 * 13), ADMIN_ID); // inside the horizon
      await service.create(window(24 * 15), ADMIN_ID); // beyond it
      await service.create(window(72), ADMIN_ID);
      store.records.push({
        ...(store.records[0] as (typeof store.records)[number]),
        id: 'in-progress',
        startsAt: new Date(NOW.getTime() - HOUR),
        endsAt: new Date(NOW.getTime() + HOUR),
      });

      const upcoming = await service.upcoming();

      expect(upcoming.map((w) => w.id)).toEqual([
        'in-progress',
        '64b7f0000000000000ee0003',
        '64b7f0000000000000ee0001',
      ]);
    });

    it('reuses the store read within the TTL, and reads again after it', async () => {
      await service.upcoming();
      clock.advance(UPCOMING_CACHE_TTL_MS - 1);
      await service.upcoming();
      expect(store.upcomingReads).toBe(1);

      clock.advance(1);
      await service.upcoming();
      expect(store.upcomingReads).toBe(2);
    });

    it('drops a window that ended while the cache was warm', async () => {
      await service.create(window(1, 1), ADMIN_ID); // 13:00Z to 14:00Z
      clock.set(new Date('2026-03-01T13:59:50.000Z'));
      expect((await service.upcoming()).length).toBe(1);

      clock.advance(20 * 1000); // 14:00:10Z: the end has passed, the cache is still warm
      expect(await service.upcoming()).toEqual([]);
      expect(store.upcomingReads).toBe(1);
    });

    it('treats a clock that went backwards as a cache miss', async () => {
      await service.upcoming();
      clock.set(new Date(NOW.getTime() - DAY));
      await service.upcoming();
      expect(store.upcomingReads).toBe(2);
    });

    it('drops the cache when a window is created, so the admin sees it at once', async () => {
      await service.upcoming();
      await service.create(window(72), ADMIN_ID);
      expect((await service.upcoming()).length).toBe(1);
      expect(store.upcomingReads).toBe(2);
    });

    it('drops the cache when a window is removed', async () => {
      const created = await service.create(window(72), ADMIN_ID);
      await service.upcoming();
      await service.remove(created.id);
      expect(await service.upcoming()).toEqual([]);
    });
  });

  // BR-003-03: the public read is on every page view, so a slow database must not get one query
  // per visitor
  describe('upcoming: concurrent misses', () => {
    it('share one read of the store', async () => {
      await service.create(window(72), ADMIN_ID);
      const held = store.holdNextUpcoming();

      const first = service.upcoming();
      const second = service.upcoming();
      held.release();

      expect(await first).toHaveLength(1);
      expect(await second).toEqual(await first);
      expect(store.upcomingReads).toBe(1);
    });

    it('share a failed read, which is not kept: the next caller reads again', async () => {
      const held = store.holdNextUpcoming();
      const first = service.upcoming();
      const second = service.upcoming();
      held.fail(new Error('database away'));

      await expect(first).rejects.toThrow('database away');
      await expect(second).rejects.toThrow('database away');
      expect(store.upcomingReads).toBe(1);

      await expect(service.upcoming()).resolves.toEqual([]);
      expect(store.upcomingReads).toBe(2);
    });
  });

  // BR-003-03, AR-24: a read may never answer (a lost reply, a wait for a connection), and
  // maxTimeMS bounds none of that, so only a young read is joined
  describe('upcoming: a read that takes too long', () => {
    /** Fails by name, instead of by the test's timeout, when a caller is stuck on a held read. */
    const answered = <T>(promise: Promise<T>) =>
      Promise.race([
        promise,
        new Promise<string>((resolve) => setTimeout(() => resolve('still pending'), 100)),
      ]);

    it('is joined while it is young', async () => {
      const held = store.holdNextUpcoming();
      const first = service.upcoming();
      clock.advance(UPCOMING_JOIN_MAX_AGE_MS - 1);
      const joined = service.upcoming();
      held.release();

      await expect(joined).resolves.toEqual(await first);
      expect(store.upcomingReads).toBe(1);
    });

    it('is not joined once it is old: the next caller reads again and is answered', async () => {
      await service.create(window(72), ADMIN_ID);
      store.holdNextUpcoming(); // never answers
      void service.upcoming();
      clock.advance(UPCOMING_JOIN_MAX_AGE_MS);

      await expect(answered(service.upcoming())).resolves.toHaveLength(1);
      expect(store.upcomingReads).toBe(2);
    });

    it('is not joined when the clock went backwards since it started', async () => {
      store.holdNextUpcoming(); // never answers
      void service.upcoming();
      clock.advance(-1);

      await expect(answered(service.upcoming())).resolves.toEqual([]);
      expect(store.upcomingReads).toBe(2);
    });

    it('does not overwrite what a newer read cached when it answers at last', async () => {
      const older = store.holdNextUpcoming();
      const stale = service.upcoming(); // sees no window
      // a window another API process announced: nothing here is invalidated
      store.records.push({
        id: 'elsewhere',
        startsAt: new Date(NOW.getTime() + HOUR),
        endsAt: new Date(NOW.getTime() + 2 * HOUR),
        message: 'Manutenção',
        announcedAt: NOW,
        createdBy: ADMIN_ID,
        createdAt: NOW,
      });
      clock.advance(UPCOMING_JOIN_MAX_AGE_MS);
      expect(await answered(service.upcoming())).toHaveLength(1);

      older.release();
      await expect(stale).resolves.toEqual([]);

      expect(await service.upcoming()).toHaveLength(1);
      expect(store.upcomingReads).toBe(2);
    });

    it('does not end the sharing of the newer read when it answers while that one runs', async () => {
      const older = store.holdNextUpcoming();
      const stale = service.upcoming();
      clock.advance(UPCOMING_JOIN_MAX_AGE_MS);
      const newer = store.holdNextUpcoming();
      const fresh = service.upcoming();
      older.release();
      await stale;

      const joined = service.upcoming();
      newer.release();

      await expect(joined).resolves.toEqual(await fresh);
      expect(store.upcomingReads).toBe(2);
    });
  });

  // BR-003-03: a read that was under way when the windows changed is stale
  describe('upcoming: a change while a read is under way', () => {
    it('does not put a removed window back in the cache', async () => {
      const created = await service.create(window(72), ADMIN_ID);
      const held = store.holdNextUpcoming();
      const stale = service.upcoming();
      await service.remove(created.id);
      held.release();
      await stale;

      expect(await service.upcoming()).toEqual([]);
    });

    it('does not hide a new window behind what was read before it', async () => {
      const held = store.holdNextUpcoming();
      const stale = service.upcoming();
      await service.create(window(72), ADMIN_ID);
      const after = service.upcoming();
      held.release();
      await stale;

      expect(await after).toHaveLength(1);
      expect(await service.upcoming()).toHaveLength(1);
    });

    it('does not let a caller who came after the change join the stale read', async () => {
      const created = await service.create(window(72), ADMIN_ID);
      const held = store.holdNextUpcoming();
      const stale = service.upcoming();
      await service.remove(created.id);

      const after = service.upcoming();
      held.release();

      expect(await after).toEqual([]);
      expect(await stale).toHaveLength(1); // asked before the removal
    });

    it('keeps the newer read shared when the stale one ends first', async () => {
      const created = await service.create(window(72), ADMIN_ID);
      const older = store.holdNextUpcoming();
      const stale = service.upcoming();
      await service.remove(created.id);
      const newer = store.holdNextUpcoming();
      const fresh = service.upcoming();
      older.release();
      await stale;

      const joined = service.upcoming();
      newer.release();

      expect(await joined).toEqual([]);
      expect(await fresh).toEqual([]);
      expect(store.upcomingReads).toBe(2);
    });
  });

  describe('remove', () => {
    it('removes a window that has not started', async () => {
      const created = await service.create(window(72), ADMIN_ID);
      await service.remove(created.id);
      expect(store.records).toEqual([]);
    });

    it('refuses a window that started, with its id', async () => {
      const created = await service.create(window(72), ADMIN_ID);
      clock.set(new Date(created.startsAt.getTime())); // starts exactly now: started
      const error = await failure(service.remove(created.id));
      expect(error.code).toBe('MAINTENANCE_WINDOW_ALREADY_STARTED');
      expect(error.context).toEqual({ id: created.id });
      expect(store.records.length).toBe(1);
    });

    it('answers not found for an unknown id', async () => {
      const error = await failure(service.remove('64b7f00000000000000000ff'));
      expect(error.code).toBe('MAINTENANCE_WINDOW_NOT_FOUND');
    });
  });

  it('pages the admin list through the store', async () => {
    await service.create(window(72), ADMIN_ID);
    const page = await service.findPage({ page: 1, pageSize: 20 });
    expect(page.total).toBe(1);
  });
});
