// SPEC-008 BR-008-02, ADR-006: the preference writes of one request commit together or not at all.
// Over a stubbed model (TS-01); the real transaction is in test/integration.
import { describe, expect, it, vi } from 'vitest';
import { anAccessContext } from '../../test/fakes/fake-access-sources.js';
import { NotificationPreferencesRepository } from './notification-preferences.repository.js';

const ctx = await anAccessContext('64b7f0000000000000000001');
const SESSION = { id: 'session' };

function build(updateOne: ReturnType<typeof vi.fn>) {
  const transaction = vi.fn(async (work: (session: unknown) => Promise<void>) => work(SESSION));
  const model = {
    modelName: 'NotificationPreferenceEntity',
    schema: { path: () => true },
    db: { transaction },
    updateOne,
  };
  return { transaction, repository: new NotificationPreferencesRepository(model as never) };
}

const AT = new Date('2026-12-24T12:00:00.000Z');
const writes = [
  { eventType: 'PROPERTY_DATE_REMINDER', channel: 'EMAIL', enabled: false },
  { eventType: 'FOLLOWED_PROPERTY_CHANGE', channel: 'EMAIL', enabled: false },
];

describe('NotificationPreferencesRepository.upsertMany', () => {
  it('ADR-006: every upsert of the list runs inside one transaction, on its session', async () => {
    const updateOne = vi.fn().mockResolvedValue({});
    const { repository, transaction } = build(updateOne);

    await repository.upsertMany(ctx, writes, AT);

    expect(transaction).toHaveBeenCalledTimes(1);
    expect(updateOne).toHaveBeenCalledTimes(2);
    for (const call of updateOne.mock.calls) expect(call[2]).toMatchObject({ session: SESSION });
  });

  it('ADR-006: the caller’s own work joins the transaction, after the upserts, on its session', async () => {
    const updateOne = vi.fn().mockResolvedValue({});
    const { repository, transaction } = build(updateOne);
    const within = vi.fn(async () => {
      expect(updateOne).toHaveBeenCalledTimes(2);
    });

    await repository.upsertMany(ctx, writes, AT, within);

    expect(transaction).toHaveBeenCalledTimes(1);
    expect(within).toHaveBeenCalledWith(SESSION);
  });

  it('ADR-006: a failure of the caller’s work is raised from the transaction', async () => {
    const { repository } = build(vi.fn().mockResolvedValue({}));

    await expect(
      repository.upsertMany(ctx, writes, AT, () => Promise.reject(new Error('cancel failed'))),
    ).rejects.toThrow('cancel failed');
  });

  it('BR-008-02: a failure inside the transaction is raised, not swallowed', async () => {
    const updateOne = vi
      .fn()
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error('network down'));
    const { repository, transaction } = build(updateOne);

    await expect(repository.upsertMany(ctx, writes, AT)).rejects.toThrow('network down');

    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it('AR-37: a lost race (E11000) reruns the whole transaction, then succeeds', async () => {
    const duplicate = Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
    const updateOne = vi
      .fn()
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(duplicate)
      .mockResolvedValue({});
    const { repository, transaction } = build(updateOne);

    await repository.upsertMany(ctx, writes, AT);

    expect(transaction).toHaveBeenCalledTimes(2);
  });

  it('AR-37: the race is retried a bounded number of times, then the fault is raised', async () => {
    const duplicate = Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
    const { repository, transaction } = build(vi.fn().mockRejectedValue(duplicate));

    await expect(repository.upsertMany(ctx, writes, AT)).rejects.toBe(duplicate);

    expect(transaction).toHaveBeenCalledTimes(3);
  });

  it('ADR-006: nothing to write opens no transaction and no session', async () => {
    const updateOne = vi.fn();
    const { repository, transaction } = build(updateOne);

    await repository.upsertMany(ctx, [], AT);

    expect(transaction).not.toHaveBeenCalled();
    expect(updateOne).not.toHaveBeenCalled();
  });

  it('BR-002-25: a read-only context writes nothing and opens no transaction', async () => {
    const { repository, transaction } = build(vi.fn());

    await expect(
      repository.upsertMany({ accountId: ctx.accountId, readOnly: true } as never, writes, AT),
    ).rejects.toThrow();

    expect(transaction).not.toHaveBeenCalled();
  });
});

// SPEC-008 BR-008-12, BR-008-37: the write of a public link.
describe('NotificationPreferencesRepository.turnOffByUnsubscribeLink', () => {
  const account = '64b7f0000000000000000001';

  it('writes only "off", recorded with its moment and source and nothing of the link', async () => {
    const updateOne = vi.fn().mockResolvedValue({});
    const { repository } = build(updateOne);

    await repository.turnOffByUnsubscribeLink(
      account,
      ['SAVED_FILTER_NEW_PROPERTIES', 'FOLLOWED_PROPERTY_CHANGE'],
      AT,
    );

    expect(updateOne).toHaveBeenCalledTimes(2);
    for (const [, pipeline] of updateOne.mock.calls) {
      const [{ $set }] = pipeline as [{ $set: Record<string, unknown> }];
      expect($set['enabled']).toBe(false);
      const written = JSON.stringify(pipeline);
      expect(written).toContain(
        JSON.stringify({ $literal: { enabled: false, at: AT, source: 'ONE_CLICK' } }),
      );
      expect(written).not.toContain('"enabled":true');
      expect(written).not.toContain('link');
    }
  });
});
