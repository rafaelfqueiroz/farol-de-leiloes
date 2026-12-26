// SPEC-008 BR-008-02..07: the preferences service over a stubbed repository (TS-01).
import { describe, expect, it, vi } from 'vitest';
import { DomainError } from '../common/errors/domain-error.js';
import { anAccessContext } from '../../test/fakes/fake-access-sources.js';
import { FakeClock } from '../../test/fakes/fake-clock.js';
import { NotificationPreferencesService } from './notification-preferences.service.js';

const ctx = await anAccessContext('64b7f0000000000000000001');

const SESSION = { id: 'session' };
const NOW = new Date('2026-12-24T12:00:00.000Z');

function build(stored: { eventType: string; channel: string; enabled: boolean }[] = []) {
  const repository = {
    findAllOfAccount: vi.fn().mockResolvedValue(stored),
    // as the repository does: the caller's work runs inside the same transaction, on its session
    upsertMany: vi.fn(
      async (
        _ctx: unknown,
        _writes: unknown,
        _at: Date,
        within?: (session: unknown) => Promise<void>,
      ) => {
        await within?.(SESSION);
      },
    ),
  };
  const effects = { run: vi.fn().mockResolvedValue(0) };
  const users = { holdCredentialVersion: vi.fn().mockResolvedValue(undefined) };
  return {
    repository,
    effects,
    users,
    service: new NotificationPreferencesService(
      repository as never,
      effects as never,
      new FakeClock(NOW),
      users as never,
    ),
  };
}

describe('NotificationPreferencesService.list', () => {
  it('BR-008-04, BR-008-05: a searcher gets its six events, all on by default, account ones locked', async () => {
    const { service } = build();

    const list = await service.list(ctx);

    expect(list.map((item) => [item.eventType, item.locked])).toEqual([
      ['EMAIL_CONFIRMATION', true],
      ['PASSWORD_RECOVERY', true],
      ['ADVISOR_INVITATION', true],
      ['SAVED_FILTER_NEW_PROPERTIES', false],
      ['FOLLOWED_PROPERTY_CHANGE', false],
      ['PROPERTY_DATE_REMINDER', false],
    ]);
    expect(list.every((item) => item.channels[0]?.enabled === true)).toBe(true);
  });

  it('BR-008-02: a stored change shows over the default', async () => {
    const { service } = build([
      { eventType: 'PROPERTY_DATE_REMINDER', channel: 'EMAIL', enabled: false },
    ]);

    const list = await service.list(ctx);

    expect(list.find((i) => i.eventType === 'PROPERTY_DATE_REMINDER')?.channels).toEqual([
      { channel: 'EMAIL', enabled: false },
    ]);
  });
});

describe('NotificationPreferencesService.update', () => {
  it('stores the changes and answers the resolved list', async () => {
    const { service, repository } = build();
    const changes = [{ eventType: 'PROPERTY_DATE_REMINDER', channel: 'EMAIL', enabled: false }];

    await service.update(ctx, changes, 0);

    // BR-008-12: the moment the history records
    expect(repository.upsertMany).toHaveBeenCalledWith(ctx, changes, NOW, expect.any(Function));
  });

  it('SPEC-008: what a turned-off event ends runs inside the write’s transaction, and its count is answered', async () => {
    const { service, effects } = build();
    effects.run.mockResolvedValue(3);

    const result = await service.update(
      ctx,
      [
        { eventType: 'PROPERTY_DATE_REMINDER', channel: 'EMAIL', enabled: false },
        { eventType: 'FOLLOWED_PROPERTY_CHANGE', channel: 'EMAIL', enabled: true },
      ],
      0,
    );

    expect(effects.run).toHaveBeenCalledWith(['PROPERTY_DATE_REMINDER'], ctx, SESSION);
    expect(result.cancelledReminders).toBe(3);
    expect(result.preferences.map((item) => item.eventType)).toContain('PROPERTY_DATE_REMINDER');
  });

  it("DL-001-02: holds the account at the session's credential version inside the transaction", async () => {
    const { service, users } = build();

    await service.update(
      ctx,
      [{ eventType: 'PROPERTY_DATE_REMINDER', channel: 'EMAIL', enabled: false }],
      3,
    );

    expect(users.holdCredentialVersion).toHaveBeenCalledWith(ctx.accountId, 3, SESSION);
  });

  it('turning an event on ends nothing', async () => {
    const { service, effects } = build();

    const result = await service.update(
      ctx,
      [{ eventType: 'PROPERTY_DATE_REMINDER', channel: 'EMAIL', enabled: true }],
      0,
    );

    expect(effects.run).toHaveBeenCalledWith([], ctx, SESSION);
    expect(result.cancelledReminders).toBe(0);
  });

  it.each([
    ['NOPE', 'EMAIL', 'NOTIFICATION_EVENT_UNKNOWN', {}],
    [
      'RADAR_NEW_OPPORTUNITIES',
      'EMAIL',
      'NOTIFICATION_EVENT_NOT_OFFERED',
      { eventType: 'RADAR_NEW_OPPORTUNITIES' },
    ],
    ['PASSWORD_RECOVERY', 'EMAIL', 'NOTIFICATION_EVENT_LOCKED', { eventType: 'PASSWORD_RECOVERY' }],
    [
      'PROPERTY_DATE_REMINDER',
      'WHATSAPP',
      'NOTIFICATION_CHANNEL_UNAVAILABLE',
      { eventType: 'PROPERTY_DATE_REMINDER' },
    ],
  ])(
    'BR-008-03/05/07: %s on %s is refused as %s and nothing is written',
    async (eventType, channel, code, context) => {
      const { service, repository } = build();

      const error = await service
        .update(
          ctx,
          [
            { eventType: 'FOLLOWED_PROPERTY_CHANGE', channel: 'EMAIL', enabled: false },
            { eventType, channel, enabled: false },
          ],
          0,
        )
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(DomainError);
      expect(error).toMatchObject({ code, context });
      expect(repository.upsertMany).not.toHaveBeenCalled();
    },
  );
});

describe('NotificationPreferencesService.isEmailOn (request path)', () => {
  it('BR-008-04: on until the account turns it off', async () => {
    await expect(build().service.isEmailOn(ctx, 'PROPERTY_DATE_REMINDER')).resolves.toBe(true);
    const off = build([{ eventType: 'PROPERTY_DATE_REMINDER', channel: 'EMAIL', enabled: false }]);
    await expect(off.service.isEmailOn(ctx, 'PROPERTY_DATE_REMINDER')).resolves.toBe(false);
  });
});
