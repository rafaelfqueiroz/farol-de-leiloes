// SPEC-008 BR-008-14, BR-008-15, DL-008-04, DL-008-05 / BR-007-11: the alert switch of a saved
// filter, with the repositories, the search, the transaction and the clock stubbed (TS-04). What the
// database does with the transaction (atomicity, the race, the 50,000 codes) is
// test/integration/saved-filter-alerts.spec.ts.
import { describe, expect, it, vi } from 'vitest';
import { Types } from 'mongoose';
import { DomainError } from '../common/errors/domain-error.js';
import { Decimal } from '../common/money/money.js';
import { SavedFiltersService } from './saved-filters.service.js';
import { toStoredFilterData } from './saved-filters.mapper.js';
import { testBusinessConfig } from '../../test/support/test-env.js';
import { anAccessContext } from '../../test/fakes/fake-access-sources.js';
import { FakeClock } from '../../test/fakes/fake-clock.js';
import type { SavedFilterRecord } from './saved-filters.repository.js';

const ctx = await anAccessContext('64b7f0000000000000000001');
const ID = '64b7f00000000000000000aa';
const NOW = new Date('2026-03-10T12:00:00.000Z');
const SESSION = { session: true };

function stored(overrides: Partial<SavedFilterRecord> = {}): SavedFilterRecord {
  return {
    _id: new Types.ObjectId(ID),
    userId: new Types.ObjectId('64b7f0000000000000000001'),
    name: 'Natal',
    nameKey: 'natal',
    slot: 1,
    filters: toStoredFilterData({ state: 'RN', city: ['Natal'], maxPrice: new Decimal('300000') }),
    createdAt: new Date('2026-01-15T12:00:00.000Z'),
    ...overrides,
  };
}
const ON = stored({ alertsEnabled: true, alertsEnabledAt: NOW });

function build(
  options: {
    found?: (SavedFilterRecord | null)[];
    codes?: string[];
    clock?: FakeClock;
    onRead?: () => void;
  } = {},
) {
  const calls: string[] = [];
  const found = [...(options.found ?? [stored()])];
  const savedFilters = {
    findById: vi.fn(() => Promise.resolve(found.length > 1 ? found.shift() : found[0])),
    turnAlertsOn: vi.fn((): Promise<SavedFilterRecord | null> => {
      calls.push('flip-on');
      return Promise.resolve(ON);
    }),
    turnAlertsOff: vi.fn((): Promise<SavedFilterRecord | null> => {
      calls.push('flip-off');
      return Promise.resolve(stored({ alertsEnabled: false }));
    }),
    deleteByIdInSession: vi.fn(() => {
      calls.push('delete-filter');
      return Promise.resolve();
    }),
  };
  const alerts = {
    replaceBaseline: vi.fn(() => {
      calls.push('baseline');
      return Promise.resolve();
    }),
    deleteOfFilter: vi.fn(() => {
      calls.push('delete-alert');
      return Promise.resolve();
    }),
  };
  const auctions = {
    findMatchingCodes: vi.fn(() => {
      calls.push('read-codes');
      options.onRead?.();
      return Promise.resolve(options.codes ?? ['C1', 'C2']);
    }),
  };
  const connection = {
    transaction: vi.fn(async (run: (session: unknown) => Promise<unknown>) => {
      calls.push('begin');
      const result = await run(SESSION);
      calls.push('commit');
      return result;
    }),
  };
  const service = new SavedFiltersService(
    savedFilters as never,
    testBusinessConfig(),
    alerts as never,
    auctions as never,
    connection as never,
    options.clock ?? new FakeClock(NOW),
  );
  return { service, savedFilters, alerts, auctions, connection, calls };
}

describe('SavedFiltersService.setAlerts on (BR-008-14, BR-008-15)', () => {
  it('BR-008-15: reads the matching codes of the saved criteria BEFORE the transaction, then flips and baselines in it', async () => {
    const { service, auctions, alerts, savedFilters, calls } = build();

    const saved = await service.setAlerts(ctx, ID, true);

    expect(calls).toEqual(['read-codes', 'begin', 'flip-on', 'baseline', 'commit']);
    // the search's criteria as the query DTO reads them (its default sort included), no paging
    expect(auctions.findMatchingCodes).toHaveBeenCalledWith(
      expect.objectContaining({ state: 'RN', city: ['Natal'], maxPrice: new Decimal('300000') }),
    );
    const [asked] = auctions.findMatchingCodes.mock.calls[0] as unknown as [object];
    expect(asked).not.toHaveProperty('page');
    expect(asked).not.toHaveProperty('pageSize');
    expect(savedFilters.turnAlertsOn).toHaveBeenCalledWith(ctx, ID, NOW, SESSION);
    expect(alerts.replaceBaseline).toHaveBeenCalledWith(ctx, ID, NOW, ['C1', 'C2'], SESSION);
    expect(saved).toMatchObject({ _id: ID, name: 'Natal', alertsEnabled: true });
    expect(saved.alertsEnabledAt).toEqual(NOW);
  });

  it('BR-008-15: the instant is taken BEFORE the read, so it is never later than the data it describes', async () => {
    const clock = new FakeClock(NOW);
    const { service, savedFilters, alerts } = build({ clock, onRead: () => clock.advance(1000) });

    await service.setAlerts(ctx, ID, true);

    expect(savedFilters.turnAlertsOn).toHaveBeenCalledWith(ctx, ID, NOW, SESSION);
    expect(alerts.replaceBaseline).toHaveBeenCalledWith(ctx, ID, NOW, ['C1', 'C2'], SESSION);
  });

  it('BR-008-15: a filter matching nothing is baselined with an empty set (alerts on, nothing known)', async () => {
    const { service, alerts } = build({ codes: [] });

    await service.setAlerts(ctx, ID, true);

    expect(alerts.replaceBaseline).toHaveBeenCalledWith(ctx, ID, NOW, [], SESSION);
  });

  it('BR-008-14: already on is idempotent: no read of the catalogue, no transaction, no new baseline', async () => {
    const { service, auctions, connection, alerts } = build({ found: [ON] });

    await expect(service.setAlerts(ctx, ID, true)).resolves.toMatchObject({
      alertsEnabled: true,
      alertsEnabledAt: NOW,
    });
    expect(auctions.findMatchingCodes).not.toHaveBeenCalled();
    expect(connection.transaction).not.toHaveBeenCalled();
    expect(alerts.replaceBaseline).not.toHaveBeenCalled();
  });

  it('BR-008-15: a request that loses the race (the flip matched nothing, the filter is on) writes no baseline', async () => {
    const { service, savedFilters, alerts, calls } = build({ found: [stored(), ON] });
    savedFilters.turnAlertsOn.mockResolvedValueOnce(null);

    await expect(service.setAlerts(ctx, ID, true)).resolves.toMatchObject({ alertsEnabled: true });

    expect(alerts.replaceBaseline).not.toHaveBeenCalled();
    expect(calls).toEqual(['read-codes', 'begin', 'commit']);
  });

  it('AR-14: a filter that vanished between the read and the flip is SAVED_FILTER_NOT_FOUND', async () => {
    const { service, savedFilters, alerts } = build({ found: [stored(), null] });
    savedFilters.turnAlertsOn.mockResolvedValueOnce(null);

    await expect(service.setAlerts(ctx, ID, true)).rejects.toEqual(
      new DomainError('SAVED_FILTER_NOT_FOUND'),
    );
    expect(alerts.replaceBaseline).not.toHaveBeenCalled();
  });

  it('AR-14: another account’s, a missing and a malformed id are the module’s not-found, nothing else touched', async () => {
    const { service, auctions, connection } = build({ found: [null] });

    await expect(service.setAlerts(ctx, 'not-an-id', true)).rejects.toEqual(
      new DomainError('SAVED_FILTER_NOT_FOUND'),
    );
    expect(auctions.findMatchingCodes).not.toHaveBeenCalled();
    expect(connection.transaction).not.toHaveBeenCalled();
  });

  it('BR-008-14: stored criteria the search itself would refuse keep alerts off (VALIDATION_FAILED naming the fields), nothing written', async () => {
    const odd = stored({ filters: toStoredFilterData({ state: 'Rio' }) });
    const { service, auctions, connection } = build({ found: [odd] });

    await expect(service.setAlerts(ctx, ID, true)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      context: { fields: ['state'] },
    });
    expect(auctions.findMatchingCodes).not.toHaveBeenCalled();
    expect(connection.transaction).not.toHaveBeenCalled();
  });

  it('BR-002-25: a read-only context (a grant’s view) is FORBIDDEN before anything is read', async () => {
    const { service, savedFilters } = build();
    const readOnly = { ...ctx, readOnly: true } as typeof ctx;

    await expect(service.setAlerts(readOnly, ID, true)).rejects.toEqual(
      new DomainError('FORBIDDEN'),
    );
    expect(savedFilters.findById).not.toHaveBeenCalled();
  });
});

describe('SavedFiltersService.setAlerts off (BR-008-14)', () => {
  it('flips off and deletes the baseline in one transaction', async () => {
    const { service, calls, savedFilters, alerts } = build({ found: [ON] });

    const saved = await service.setAlerts(ctx, ID, false);

    expect(calls).toEqual(['begin', 'flip-off', 'delete-alert', 'commit']);
    expect(savedFilters.turnAlertsOff).toHaveBeenCalledWith(ctx, ID, SESSION);
    expect(alerts.deleteOfFilter).toHaveBeenCalledWith(ctx, ID, SESSION);
    expect(saved).toMatchObject({ alertsEnabled: false, alertsEnabledAt: null });
  });

  it('already off is idempotent: nothing is written', async () => {
    const { service, connection } = build({ found: [stored()] });

    await expect(service.setAlerts(ctx, ID, false)).resolves.toMatchObject({
      alertsEnabled: false,
      alertsEnabledAt: null,
    });
    expect(connection.transaction).not.toHaveBeenCalled();
  });

  it('AR-14: a missing or foreign filter is SAVED_FILTER_NOT_FOUND', async () => {
    const { service } = build({ found: [null] });

    await expect(service.setAlerts(ctx, ID, false)).rejects.toEqual(
      new DomainError('SAVED_FILTER_NOT_FOUND'),
    );
  });

  it('a filter that vanished or was turned off by a racing request answers as stored, never a 500', async () => {
    const { service, savedFilters } = build({ found: [ON, stored()] });
    savedFilters.turnAlertsOff.mockResolvedValueOnce(null);

    await expect(service.setAlerts(ctx, ID, false)).resolves.toMatchObject({
      alertsEnabled: false,
    });
  });
});

describe('SavedFiltersService.delete ends the alerts (BR-007-11, BR-008-14)', () => {
  it('deletes the filter and its baseline in the same transaction', async () => {
    const { service, calls } = build();

    await expect(service.delete(ctx, ID)).resolves.toBe(true);

    expect(calls).toEqual(['begin', 'delete-filter', 'delete-alert', 'commit']);
  });

  it('a filter that is not the account’s is SAVED_FILTER_NOT_FOUND and the baseline is not touched', async () => {
    const { service, savedFilters, alerts } = build();
    savedFilters.deleteByIdInSession.mockRejectedValueOnce(
      new DomainError('SAVED_FILTER_NOT_FOUND'),
    );

    await expect(service.delete(ctx, ID)).rejects.toEqual(
      new DomainError('SAVED_FILTER_NOT_FOUND'),
    );
    expect(alerts.deleteOfFilter).not.toHaveBeenCalled();
  });
});
