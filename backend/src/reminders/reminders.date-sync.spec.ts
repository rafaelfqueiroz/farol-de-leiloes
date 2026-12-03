// SPEC-007 BR-007-18, BR-007-19: the daily update's signal reaches the reminders of the properties
// whose dates may have moved, and only those; one property's failure never stops the others.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DailyUpdateBus } from '../auctions/import-runs/daily-update-bus.js';
import { expectNoneLogged, spyOnLogger } from '../../test/support/logger-spy.js';
import { RemindersDateSync } from './reminders.date-sync.js';

type Deps = ConstructorParameters<typeof RemindersDateSync>;

const entry = (propertyCode: string, type: string) => ({ propertyCode, type });

function build(entries: Array<{ propertyCode: string; type: string }>) {
  const bus = new DailyUpdateBus();
  const changes = { findByRun: vi.fn().mockResolvedValue(entries) };
  const reminders = {
    codesWithScheduledRemindersAcrossAccounts: vi.fn(async (codes: string[]) =>
      codes.filter((code) => code !== 'NOREM'),
    ),
    syncPropertyDates: vi.fn().mockResolvedValue({ moved: 1, cancelled: 0, failed: 0 }),
  };
  const sync = new RemindersDateSync(
    bus,
    changes as unknown as Deps[1],
    reminders as unknown as Deps[2],
  );
  return { bus, changes, reminders, sync };
}

afterEach(() => vi.restoreAllMocks());

describe('RemindersDateSync', () => {
  it('subscribes on start, syncs the properties with a date, availability or round change, and unsubscribes on stop', async () => {
    const { bus, changes, reminders, sync } = build([
      entry('A1', 'NEW_DATE'),
      entry('A1', 'MODALITY_OR_ROUND_CHANGED'),
      entry('B2', 'BECAME_UNAVAILABLE'),
      entry('C3', 'PRICE_DROPPED'), // not a date change
      entry('NOREM', 'NEW_DATE'), // nobody has a reminder on it
    ]);
    sync.onModuleInit();

    await bus.emit({ importRunId: 'run-1', brasiliaDate: '2099-03-09' });

    expect(changes.findByRun).toHaveBeenCalledWith('run-1');
    expect(reminders.codesWithScheduledRemindersAcrossAccounts).toHaveBeenCalledWith([
      'A1',
      'B2',
      'NOREM',
    ]);
    expect(reminders.syncPropertyDates.mock.calls.map(([code]) => code)).toEqual(['A1', 'B2']);

    sync.onModuleDestroy();
    await bus.emit({ importRunId: 'run-2', brasiliaDate: '2099-03-10' });
    expect(changes.findByRun).toHaveBeenCalledTimes(1);
    sync.onModuleDestroy(); // idempotent
  });

  it('looks the codes up 500 at a time', async () => {
    const entries = Array.from({ length: 1201 }, (_, index) => entry(`P${index}`, 'NEW_DATE'));
    const { sync, reminders } = build(entries);

    await sync.onDailyUpdate({ importRunId: 'run-1', brasiliaDate: '2099-03-09' });

    expect(
      reminders.codesWithScheduledRemindersAcrossAccounts.mock.calls.map(([codes]) => codes.length),
    ).toEqual([500, 500, 201]);
  });

  it('one property failing is logged by code and the others are still synced; counts only (SC-15)', async () => {
    const logger = spyOnLogger();
    const { sync, reminders } = build([entry('A1', 'NEW_DATE'), entry('B2', 'NEW_DATE')]);
    reminders.syncPropertyDates.mockRejectedValueOnce(new TypeError('A1 secret@example.test'));

    await sync.onDailyUpdate({ importRunId: 'run-1', brasiliaDate: '2099-03-09' });

    expect(reminders.syncPropertyDates).toHaveBeenCalledTimes(2);
    expect(logger.loggedText()).toContain('failed for a property: TypeError');
    expect(logger.loggedText()).toContain('1 reminders moved');
    expect(logger.loggedText()).toContain('1 errors');
    expectNoneLogged(logger.loggedText(), ['secret@example.test']);
  });
});
