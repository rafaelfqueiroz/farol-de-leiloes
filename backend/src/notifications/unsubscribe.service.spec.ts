// SPEC-008 BR-008-12: what a link does, over a fake repository (the database behaviour is in
// test/integration/unsubscribe.spec.ts).
import { describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../test/fakes/fake-clock.js';
import { DomainError } from '../common/errors/domain-error.js';
import type { StoredPreference } from './domain/notification-events.js';
import { UnsubscribeService } from './unsubscribe.service.js';

const ACCOUNT = '64b7f0000000000000000a01';
const NOW = new Date('2026-12-24T12:00:00.000Z');
const REMINDER = 'PROPERTY_DATE_REMINDER';
const INVALID = new DomainError('UNSUBSCRIBE_LINK_INVALID');

const row = (enabled: boolean): StoredPreference => ({
  eventType: REMINDER,
  channel: 'EMAIL',
  enabled,
});

type Opened = { accountId: string; kind: 'digest' | 'reminder' };

function build({
  stored = [],
  account = { status: 'active' } as { status?: string } | null,
  opened = { accountId: ACCOUNT, kind: 'reminder' } as Opened | null,
}: {
  stored?: StoredPreference[];
  account?: { status?: string } | null;
  opened?: Opened | null;
} = {}) {
  const repository = {
    findAllOfAccountByUnsubscribeLink: vi.fn().mockResolvedValue(stored),
    turnOffByUnsubscribeLink: vi.fn().mockResolvedValue(undefined),
  };
  const links = { read: vi.fn(() => opened) };
  const users = { findById: vi.fn().mockResolvedValue(account) };
  const service = new UnsubscribeService(
    links as never,
    repository as never,
    users as never,
    new FakeClock(NOW),
  );
  return { service, repository, users };
}

const actions = ['status', 'confirm', 'oneClick'] as const;

describe('UnsubscribeService', () => {
  describe('SC-05: one refusal for every link that is not good', () => {
    it.each(actions)('%s refuses a token that does not open, reading nothing', async (action) => {
      const { service, users, repository } = build({ opened: null });

      await expect(service[action]('x')).rejects.toEqual(INVALID);

      expect(users.findById).not.toHaveBeenCalled();
      expect(repository.findAllOfAccountByUnsubscribeLink).not.toHaveBeenCalled();
    });

    it.each(actions)('%s refuses an account that is gone or closed', async (action) => {
      for (const account of [null, { status: 'closed' }]) {
        const { service, repository } = build({ account });

        await expect(service[action]('x')).rejects.toEqual(INVALID);

        expect(repository.findAllOfAccountByUnsubscribeLink).not.toHaveBeenCalled();
        expect(repository.turnOffByUnsubscribeLink).not.toHaveBeenCalled();
      }
    });
  });

  it('status says the kind and whether it is off, and writes nothing', async () => {
    const off = build({ stored: [row(false)] });
    const on = build();

    expect(await off.service.status('x')).toEqual({ kind: 'reminder', off: true });
    expect(await on.service.status('x')).toEqual({ kind: 'reminder', off: false });

    expect(off.repository.turnOffByUnsubscribeLink).not.toHaveBeenCalled();
    expect(on.repository.turnOffByUnsubscribeLink).not.toHaveBeenCalled();
  });

  it('turns off the kind of the link, at this moment', async () => {
    const { service, repository } = build();

    await service.oneClick('x');

    expect(repository.turnOffByUnsubscribeLink).toHaveBeenCalledWith(ACCOUNT, [REMINDER], NOW);
  });

  it('confirm turns off as one click does, and answers the kind alone', async () => {
    const { service, repository } = build({ opened: { accountId: ACCOUNT, kind: 'digest' } });

    expect(await service.confirm('x')).toEqual({ kind: 'digest' });

    expect(repository.turnOffByUnsubscribeLink).toHaveBeenCalledWith(
      ACCOUNT,
      ['SAVED_FILTER_NEW_PROPERTIES', 'FOLLOWED_PROPERTY_CHANGE'],
      NOW,
    );
  });

  it('BR-008-37: has nothing that turns e-mails on: its whole surface is status and turning off', () => {
    const own = Object.getOwnPropertyNames(UnsubscribeService.prototype).sort();

    expect(own).toEqual(['confirm', 'constructor', 'oneClick', 'open', 'status', 'turnOff']);
  });
});
