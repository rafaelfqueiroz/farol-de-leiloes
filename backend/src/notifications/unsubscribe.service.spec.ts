// SPEC-008 BR-008-12: what a link does, over a fake repository (the database behaviour is in
// test/integration/unsubscribe.spec.ts).
import { describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../test/fakes/fake-clock.js';
import { DomainError } from '../common/errors/domain-error.js';
import type { PreferenceWithHistory } from './domain/unsubscribe.js';
import { UnsubscribeService } from './unsubscribe.service.js';

const ACCOUNT = '64b7f0000000000000000a01';
const LINK = 'this-link';
const NOW = new Date('2026-12-24T12:00:00.000Z');
const REMINDER = 'PROPERTY_DATE_REMINDER';
const INVALID = new DomainError('UNSUBSCRIBE_LINK_INVALID');

const row = (enabled: boolean, link?: string): PreferenceWithHistory => ({
  eventType: REMINDER,
  channel: 'EMAIL',
  enabled,
  ...(link ? { history: [{ enabled, at: NOW, source: 'ONE_CLICK', link }] } : {}),
});

function build({
  reads = [[]],
  account = { status: 'active' } as { status?: string } | null,
  opened = { accountId: ACCOUNT, kind: 'reminder' as const, link: LINK } as {
    accountId: string;
    kind: 'digest' | 'reminder';
    link: string;
  } | null,
}: {
  reads?: PreferenceWithHistory[][];
  account?: { status?: string } | null;
  opened?: { accountId: string; kind: 'digest' | 'reminder'; link: string } | null;
} = {}) {
  const queue = [...reads];
  const repository = {
    findAllOfAccountByUnsubscribeLink: vi.fn(
      async () => (queue.length > 1 ? queue.shift() : queue[0]) ?? [],
    ),
    turnOffByUnsubscribeLink: vi.fn().mockResolvedValue(undefined),
    restoreByUnsubscribeLink: vi.fn().mockResolvedValue(undefined),
  };
  const links = { read: vi.fn(() => opened) };
  const users = { findById: vi.fn().mockResolvedValue(account) };
  const clock = new FakeClock(NOW);
  const service = new UnsubscribeService(
    links as never,
    repository as never,
    users as never,
    clock,
  );
  return { service, repository, users, clock };
}

const actions = ['status', 'confirm', 'oneClick', 'undo'] as const;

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

  it('status reads and writes nothing', async () => {
    const { service, repository } = build({ reads: [[row(false)]] });

    expect(await service.status('x')).toEqual({ kind: 'reminder', off: true, undoable: false });

    expect(repository.turnOffByUnsubscribeLink).not.toHaveBeenCalled();
    expect(repository.restoreByUnsubscribeLink).not.toHaveBeenCalled();
  });

  it('BR-008-37: status says whether this link can still undo, by the same rule as undo', async () => {
    const mine = build({ reads: [[row(false, LINK)]] });

    expect(await mine.service.status('x')).toEqual({
      kind: 'reminder',
      off: true,
      undoable: true,
    });

    mine.clock.advance(24 * 60 * 60 * 1000);
    expect(await mine.service.status('x')).toEqual({
      kind: 'reminder',
      off: true,
      undoable: false,
    });
    expect(mine.repository.restoreByUnsubscribeLink).not.toHaveBeenCalled();
  });

  it('turns off what is still on, naming the link and the moment', async () => {
    const { service, repository } = build();

    await service.oneClick('x');

    expect(repository.turnOffByUnsubscribeLink).toHaveBeenCalledWith(ACCOUNT, [REMINDER], {
      at: NOW,
      link: LINK,
    });
  });

  it('hands on every event of the kind, already off or not, so that this off is the latest', async () => {
    const { service, repository } = build({
      reads: [
        [
          { eventType: 'SAVED_FILTER_NEW_PROPERTIES', channel: 'EMAIL', enabled: false },
          { eventType: 'FOLLOWED_PROPERTY_CHANGE', channel: 'EMAIL', enabled: false },
        ],
      ],
      opened: { accountId: ACCOUNT, kind: 'digest', link: LINK },
    });

    await service.oneClick('x');

    expect(repository.turnOffByUnsubscribeLink).toHaveBeenCalledWith(
      ACCOUNT,
      ['SAVED_FILTER_NEW_PROPERTIES', 'FOLLOWED_PROPERTY_CHANGE'],
      { at: NOW, link: LINK },
    );
  });

  it('confirm answers whether this link can give it back', async () => {
    const mine = build({ reads: [[row(false, LINK)]] });
    const theirs = build({ reads: [[row(false, 'another')]] });

    expect(await mine.service.confirm('x')).toEqual({ kind: 'reminder', undoable: true });
    expect(await theirs.service.confirm('x')).toEqual({ kind: 'reminder', undoable: false });
  });

  it('a day after its off, a link gives nothing back and is not undoable', async () => {
    const old = build({ reads: [[row(false, LINK)]] });
    old.clock.advance(24 * 60 * 60 * 1000);

    expect(await old.service.undo('x')).toEqual({ kind: 'reminder', off: true });
    expect(await old.service.confirm('x')).toEqual({ kind: 'reminder', undoable: false });
    expect(old.repository.restoreByUnsubscribeLink).not.toHaveBeenCalled();
  });

  it('undo restores what this link turned off and answers the state after', async () => {
    const { service, repository } = build({ reads: [[row(false, LINK)], [row(true, LINK)]] });

    expect(await service.undo('x')).toEqual({ kind: 'reminder', off: false });

    expect(repository.restoreByUnsubscribeLink).toHaveBeenCalledWith(ACCOUNT, [REMINDER], {
      at: NOW,
      link: LINK,
    });
  });

  it('undo writes nothing when this link turned nothing off', async () => {
    const { service, repository } = build({ reads: [[row(false, 'another')]] });

    expect(await service.undo('x')).toEqual({ kind: 'reminder', off: true });

    expect(repository.restoreByUnsubscribeLink).not.toHaveBeenCalled();
  });
});
