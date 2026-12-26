// SPEC-008 BR-008-06, 07, 09, 10: the thin service over the pure decision (TS-01).
import { describe, expect, it, vi } from 'vitest';
import { NotificationEligibilityService } from './notification-eligibility.service.js';

const ID = '64b7f0000000000000000001';

function build(user: object | null, stored: object[] = []) {
  const users = { findById: vi.fn().mockResolvedValue(user) };
  const repository = { findAllOfAccountByJob: vi.fn().mockResolvedValue(stored) };
  return {
    users,
    repository,
    service: new NotificationEligibilityService(users as never, repository as never),
  };
}

describe('NotificationEligibilityService.checkByJob', () => {
  it('sends to an active, confirmed account with the default preference', async () => {
    const { service } = build({ status: 'active', emailVerified: true });
    await expect(service.checkByJob(ID, 'PROPERTY_DATE_REMINDER')).resolves.toEqual({ send: true });
  });

  it('BR-008-06: honours a stored off preference', async () => {
    const { service } = build({ status: 'active', emailVerified: true }, [
      { eventType: 'PROPERTY_DATE_REMINDER', channel: 'EMAIL', enabled: false },
    ]);
    await expect(service.checkByJob(ID, 'PROPERTY_DATE_REMINDER')).resolves.toEqual({
      send: false,
      reason: 'PREFERENCE_OFF',
    });
  });

  it('BR-008-10 / BR-008-11: a missing or malformed account id is not active; nothing is read for it', async () => {
    const missing = build(null);
    await expect(missing.service.checkByJob(ID, 'PROPERTY_DATE_REMINDER')).resolves.toEqual({
      send: false,
      reason: 'ACCOUNT_NOT_ACTIVE',
    });
    const malformed = build({ status: 'active' });
    await expect(malformed.service.checkByJob('nope', 'PROPERTY_DATE_REMINDER')).resolves.toEqual({
      send: false,
      reason: 'ACCOUNT_NOT_ACTIVE',
    });
    expect(malformed.users.findById).not.toHaveBeenCalled();
  });

  it('BR-008-07 / BR-008-09: an account event goes to an unconfirmed account', async () => {
    const { service } = build({ status: 'active', emailVerified: false });
    await expect(service.checkByJob(ID, 'EMAIL_CONFIRMATION')).resolves.toEqual({ send: true });
  });

  it('treats an absent emailVerified as unconfirmed', async () => {
    const { service } = build({ status: 'active' });
    await expect(service.checkByJob(ID, 'PROPERTY_DATE_REMINDER')).resolves.toEqual({
      send: false,
      reason: 'EMAIL_NOT_CONFIRMED',
    });
  });

  it('refuses an event type that is not in the table (a programming error)', async () => {
    const { service } = build({ status: 'active' });
    await expect(service.checkByJob(ID, 'NOPE')).rejects.toThrow('Unknown notification event type');
  });
});

describe('NotificationEligibilityService.pausesByJob', () => {
  const from = new Date('2099-01-16T15:00:00.000Z');
  const to = new Date('2099-01-16T16:00:00.000Z');

  it('BR-008-24: answers the times the notice was off and on again, or none', async () => {
    const { service, repository } = build({}, [
      {
        eventType: 'FOLLOWED_PROPERTY_CHANGE',
        channel: 'EMAIL',
        enabled: true,
        history: [
          { enabled: false, at: from },
          { enabled: true, at: to },
        ],
      },
    ]);
    await expect(service.pausesByJob(ID, 'FOLLOWED_PROPERTY_CHANGE')).resolves.toEqual([
      { from, to },
    ]);
    await expect(service.pausesByJob(ID, 'SAVED_FILTER_NEW_PROPERTIES')).resolves.toEqual([]);
    expect(repository.findAllOfAccountByJob).toHaveBeenCalledWith(ID);
  });

  it('refuses an event type that is not in the table (a programming error)', async () => {
    const { service } = build(null);
    await expect(service.pausesByJob(ID, 'NOPE')).rejects.toThrow(
      'Unknown notification event type',
    );
  });
});
