// SPEC-010 BR-010-08, BR-010-15 / SC-27: what each module's provider collects and purges, over
// hand-written repositories and services (TS-03). That the whole registry covers every model, and what
// is really stored and deleted, are the registry meta-test and test/integration/account-purge.spec.ts.
import { Types } from 'mongoose';
import { FakeClock } from '../../test/fakes/fake-clock.js';
import { describe, expect, it, vi } from 'vitest';
import type { AccessContext } from '../access/access-context.js';
import { AccountTokensPersonalData, SessionsPersonalData } from '../auth/auth.personal-data.js';
import { FavoritesPersonalData } from '../favorites/favorites.personal-data.js';
import { OfficeMembershipsPersonalData } from '../offices/office-memberships.personal-data.js';
import { NotificationLogsPersonalData } from '../reminders/notification-logs.personal-data.js';
import { RemindersPersonalData } from '../reminders/reminders.personal-data.js';
import { NotificationPreferencesPersonalData } from '../notifications/notification-preferences.personal-data.js';
import { SavedFiltersPersonalData } from '../saved-filters/saved-filters.personal-data.js';
import { UsersPersonalData } from '../users/users.personal-data.js';
import { AcceptancesPersonalData } from './acceptances.personal-data.js';
import { PersonalDataRegistry } from './registry/personal-data-registry.js';
import { ActorPseudonymsPersonalData } from './rights/actor-pseudonym.personal-data.js';
import { DataExportsPersonalData } from './rights/data-exports.personal-data.js';

const ID = '64b000000000000000000001';
const ctx = { accountId: ID } as unknown as AccessContext;
const AT = new Date('2026-03-10T15:00:00.000Z');

describe('favorites, saved filters, reminders and delivery logs', () => {
  it('favorites: the codes and when they were added; purge deletes by account', async () => {
    const repo = {
      findAllForExport: async () => ({
        items: [{ auctionCode: 'A1', createdAt: AT }, { auctionCode: 'A2' }],
        total: 2,
      }),
      purgeAccountByJob: vi.fn().mockResolvedValue(2),
    };
    const provider = new FavoritesPersonalData(new PersonalDataRegistry(), repo as never);

    expect(await provider.collect(ctx)).toEqual({
      items: [
        { auctionCode: 'A1', addedAt: AT },
        { auctionCode: 'A2', addedAt: null },
      ],
    });
    expect(await provider.purge(ID)).toEqual({ deleted: 2 });
    expect(repo.purgeAccountByJob).toHaveBeenCalledWith(ID);
  });

  it('saved filters: the criteria with prices as strings (AR-17), and a filter saved with none', async () => {
    const repo = {
      findAllForExport: async () => ({
        items: [
          {
            name: 'Natal',
            createdAt: AT,
            filters: {
              state: 'RN',
              city: ['Natal'],
              minPrice: Types.Decimal128.fromString('120000.50'),
              maxPrice: null,
            },
          },
          { name: 'Vazio', createdAt: AT, filters: undefined },
        ],
        total: 2,
      }),
      purgeAccountByJob: vi.fn().mockResolvedValue(2),
    };
    const provider = new SavedFiltersPersonalData(new PersonalDataRegistry(), repo as never);

    const { items } = (await provider.collect(ctx)) as { items: { filters: object }[] };

    expect(items[0]?.filters).toMatchObject({
      state: 'RN',
      city: ['Natal'],
      minPrice: '120000.50',
      maxPrice: null,
    });
    expect(items[1]?.filters).toMatchObject({ minPrice: null, maxPrice: null });
    expect(await provider.purge(ID)).toEqual({ deleted: 2 });
  });

  it('saved filters: the discount is exported as a string, and a filter without it has no such key (BR-010-08, AR-17)', async () => {
    const repo = {
      findAllForExport: async () => ({
        items: [
          {
            name: 'Com',
            createdAt: AT,
            filters: { minDiscount: Types.Decimal128.fromString('40') },
          },
          { name: 'Sem', createdAt: AT, filters: { state: 'RN' } },
        ],
        total: 2,
      }),
    };
    const provider = new SavedFiltersPersonalData(new PersonalDataRegistry(), repo as never);

    const { items } = (await provider.collect(ctx)) as { items: { filters: object }[] };

    expect(items[0]?.filters).toMatchObject({ minDiscount: '40.00' });
    expect(items[1]?.filters).not.toHaveProperty('minDiscount');
    expect(items[1]?.filters).not.toHaveProperty('sort');
  });

  it('reminders: exactly the reminder’s own fields, none of the legacy ones (SPEC-007 AR-28 contract)', async () => {
    const SEND_AT = new Date('2099-02-07T13:00:00.000Z');
    const DATE_AT = new Date('2099-02-08T13:00:00.000Z');
    const repo = {
      findAllForExport: async () => ({
        items: [
          {
            auctionCode: 'A1',
            auction: { code: 'A1' },
            roundLabel: '2º Leilão',
            dateAt: DATE_AT,
            leadMinutes: 1440,
            sendAt: SEND_AT,
            state: 'SCHEDULED',
            description: 'n',
            createdAt: AT,
            // left on a row the expand release wrote during the 0019 window: never exported
            channel: 'EMAIL',
            scheduledAt: SEND_AT,
            status: 'PENDING',
          },
          // a fixed-time reminder whose auction is gone (0017), sent
          {
            auction: null,
            roundLabel: null,
            dateAt: null,
            leadMinutes: null,
            sendAt: SEND_AT,
            state: 'SENT',
            sentAt: SEND_AT,
            createdAt: AT,
          },
        ],
        total: 2,
      }),
      purgeAccountByJob: vi.fn().mockResolvedValue(2),
    };
    const provider = new RemindersPersonalData(new PersonalDataRegistry(), repo as never);

    const { items } = (await provider.collect(ctx)) as { items: Record<string, unknown>[] };

    expect(items).toEqual([
      {
        auctionCode: 'A1',
        roundLabel: '2º Leilão',
        dateAt: DATE_AT,
        leadMinutes: 1440,
        sendAt: SEND_AT,
        state: 'SCHEDULED',
        cancelReason: null,
        sentAt: null,
        description: 'n',
        createdAt: AT,
      },
      {
        auctionCode: null,
        roundLabel: null,
        dateAt: null,
        leadMinutes: null,
        sendAt: SEND_AT,
        state: 'SENT',
        cancelReason: null,
        sentAt: SEND_AT,
        description: null,
        createdAt: AT,
      },
    ]);
    expect(await provider.purge(ID)).toEqual({ deleted: 2 });
  });

  it('delivery logs: the recipient the message went to is the account’s own data', async () => {
    const repo = {
      findAllForExport: async () => ({
        items: [
          {
            reminderId: new Types.ObjectId(ID),
            channel: 'EMAIL',
            recipient: 'a@example.test',
            success: false,
            errorMessage: 'x',
            createdAt: AT,
          },
          { reminderId: new Types.ObjectId(ID), channel: 'SMS', recipient: '+5511', success: true },
        ],
        total: 2,
      }),
      purgeAccountByJob: vi.fn().mockResolvedValue(2),
    };
    const provider = new NotificationLogsPersonalData(new PersonalDataRegistry(), repo as never);

    const { items } = (await provider.collect(ctx)) as { items: Record<string, unknown>[] };

    expect(items[0]).toEqual({
      reminderId: ID,
      eventType: null,
      channel: 'EMAIL',
      recipient: 'a@example.test',
      success: false,
      errorMessage: 'x',
      senderMessageId: null,
      sentAt: AT,
    });
    expect(items[1]).toMatchObject({ errorMessage: null, sentAt: null });
    expect(await provider.purge(ID)).toEqual({ deleted: 2 });
  });
});

describe('SPEC-008: delivery logs and notification preferences', () => {
  it('BR-008-33 / AR-28: a log row with no reminder (a digest or an account e-mail) is exported with a null reminder and its event type; the export does not throw', async () => {
    const repo = {
      findAllForExport: async () => ({
        items: [
          {
            userId: new Types.ObjectId(ID),
            eventType: 'SAVED_FILTER_NEW_PROPERTIES',
            channel: 'EMAIL',
            recipient: 'a@example.test',
            success: true,
            createdAt: AT,
          },
        ],
        total: 1,
      }),
    };
    const provider = new NotificationLogsPersonalData(new PersonalDataRegistry(), repo as never);

    expect(await provider.collect(ctx)).toEqual({
      items: [
        {
          reminderId: null,
          eventType: 'SAVED_FILTER_NEW_PROPERTIES',
          channel: 'EMAIL',
          recipient: 'a@example.test',
          success: true,
          errorMessage: null,
          senderMessageId: null,
          sentAt: AT,
        },
      ],
    });
  });

  it('BR-010-08, BR-010-15: preferences export what the account changed; purge deletes by account', async () => {
    const repo = {
      findAllForExport: async () => ({
        items: [
          { eventType: 'PROPERTY_DATE_REMINDER', channel: 'EMAIL', enabled: false, updatedAt: AT },
          { eventType: 'FOLLOWED_PROPERTY_CHANGE', channel: 'EMAIL', enabled: true },
        ],
        total: 2,
      }),
      purgeAccountByJob: vi.fn().mockResolvedValue(2),
    };
    const provider = new NotificationPreferencesPersonalData(
      new PersonalDataRegistry(),
      repo as never,
    );

    expect(provider.name).toBe('notificationPreferences');
    expect(await provider.collect(ctx)).toEqual({
      items: [
        { eventType: 'PROPERTY_DATE_REMINDER', channel: 'EMAIL', enabled: false, changedAt: AT },
        { eventType: 'FOLLOWED_PROPERTY_CHANGE', channel: 'EMAIL', enabled: true, changedAt: null },
      ],
    });
    expect(await provider.purge(ID)).toEqual({ deleted: 2 });
    expect(await provider.purge(ID)).toEqual({ deleted: 2 }); // idempotent: the repository decides
    expect(repo.purgeAccountByJob).toHaveBeenCalledWith(ID);
  });
});

describe('BR-010-08: the bounded "my data" view', () => {
  it('a list cut at the limit says so and how many there are; a complete one does not', async () => {
    const repo = {
      findAllForExport: vi.fn(async (_ctx: unknown, limit?: number) => ({
        items: [{ auctionCode: 'A1' }].slice(0, limit ?? 1),
        total: 900,
      })),
    };
    const provider = new FavoritesPersonalData(new PersonalDataRegistry(), repo as never);

    expect(await provider.collect(ctx, { limit: 1 })).toEqual({
      items: [{ auctionCode: 'A1', addedAt: null }],
      truncated: true,
      totals: { items: 900 },
    });
    expect(repo.findAllForExport).toHaveBeenCalledWith(ctx, 1);
    repo.findAllForExport.mockResolvedValue({ items: [{ auctionCode: 'A1' }], total: 1 });
    expect(await provider.collect(ctx)).toEqual({ items: [{ auctionCode: 'A1', addedAt: null }] });
    expect(repo.findAllForExport).toHaveBeenLastCalledWith(ctx, undefined);
  });
});

describe('the account document', () => {
  const user = (overrides: Record<string, unknown> = {}) => ({
    _id: new Types.ObjectId(ID),
    email: 'a@example.test',
    name: 'Ana',
    providers: ['local', 'google'],
    googleId: 'g-1',
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  });

  it('shows the profile, how it signs in and the legacy billing fields, never the hash', async () => {
    const provider = new UsersPersonalData(new PersonalDataRegistry(), {
      findByIdFull: async () => user({ password: '$2b$10$hash', role: 'free' }),
      accountEmailRequests: async () => [],
    } as never);

    const data = await provider.collect(ctx);

    expect(data).toMatchObject({
      id: ID,
      email: 'a@example.test',
      status: 'active',
      emailVerified: false,
      phone: null,
      signIn: { methods: ['password', 'google'], googleId: 'g-1' },
      legacyBilling: { role: 'free', stripeCustomerId: null },
    });
    expect(JSON.stringify(data)).not.toContain('$2b$');
  });

  it('BR-010-08: shows each recovery and confirmation e-mail asked for, and whether it failed to send', async () => {
    const later = new Date(AT.getTime() + 60_000);
    const held: Record<string, { at: Date; waitReleased: boolean }[]> = {
      recoveryEmailSentAt: [
        { at: AT, waitReleased: true },
        { at: later, waitReleased: false },
      ],
      confirmationEmailSentAt: [{ at: later, waitReleased: true }],
    };
    const provider = new UsersPersonalData(new PersonalDataRegistry(), {
      findByIdFull: async () => user({ role: 'free' }),
      accountEmailRequests: async (id: string, field: string) =>
        id === ID ? (held[field] ?? []) : [],
    } as never);

    const data = await provider.collect(ctx);

    expect(data.recoveryEmailRequests).toEqual([
      { at: AT, sendFailed: true },
      { at: later, sendFailed: false },
    ]);
    expect(data.confirmationEmailRequests).toEqual([{ at: later, sendFailed: true }]);
  });

  it('SC-26: holds no cpf, date of birth, sex or address any more, so the export carries none', async () => {
    const provider = new UsersPersonalData(new PersonalDataRegistry(), {
      findByIdFull: async () => user({ role: 'free' }),
      accountEmailRequests: async () => [],
    } as never);

    const data = await provider.collect(ctx);

    expect(data).not.toHaveProperty('legacyProfile');
    for (const erased of ['cpf', 'dateOfBirth', 'sex', 'address']) {
      expect(JSON.stringify(data)).not.toContain(erased);
    }
  });

  it('a Google-only account lists only Google; an unknown account is USER_NOT_FOUND', async () => {
    const googleOnly = new UsersPersonalData(new PersonalDataRegistry(), {
      findByIdFull: async () => user({ providers: ['google'] }),
      accountEmailRequests: async () => [],
    } as never);
    const missing = new UsersPersonalData(new PersonalDataRegistry(), {
      findByIdFull: async () => null,
    } as never);

    expect(await googleOnly.collect(ctx)).toMatchObject({ signIn: { methods: ['google'] } });
    await expect(missing.collect(ctx)).rejects.toMatchObject({ code: 'USER_NOT_FOUND' });
  });

  it('does not delete the document: the tombstone is the purge job’s last step', async () => {
    const provider = new UsersPersonalData(new PersonalDataRegistry(), {} as never);

    expect(await provider.purge()).toEqual({ deleted: 0 });
  });
});

describe('sign-in records', () => {
  it('sessions: instants only; purge deletes the sessions and the counter keyed by the address', async () => {
    const sessions = {
      listForAccount: async () => [{ startedAt: AT, expiresAt: AT }],
      purgeAllForUser: vi.fn().mockResolvedValue(3),
    };
    const attempts = { forgetEmail: vi.fn().mockResolvedValue(undefined) };
    const users = { findById: vi.fn().mockResolvedValue({ email: 'a@example.test' }) };
    const provider = new SessionsPersonalData(
      new PersonalDataRegistry(),
      sessions as never,
      attempts as never,
      users as never,
    );

    expect(await provider.collect(ctx)).toEqual({ items: [{ startedAt: AT, expiresAt: AT }] });
    expect(await provider.purge(ID)).toEqual({ deleted: 3 });
    expect(attempts.forgetEmail).toHaveBeenCalledWith('a@example.test');
  });

  it('sessions: with no account left there is no counter to forget', async () => {
    const attempts = { forgetEmail: vi.fn() };
    const provider = new SessionsPersonalData(
      new PersonalDataRegistry(),
      { purgeAllForUser: async () => 0 } as never,
      attempts as never,
      { findById: async () => null } as never,
    );

    await provider.purge(ID);

    expect(attempts.forgetEmail).not.toHaveBeenCalled();
  });

  it('account tokens: the pending links as purpose and instants; purge deletes every record', async () => {
    const tokens = {
      pendingFor: async () => [{ purpose: 'email_confirmation', issuedAt: AT, expiresAt: AT }],
      purgeAllForUser: vi.fn().mockResolvedValue(4),
    };
    const provider = new AccountTokensPersonalData(new PersonalDataRegistry(), tokens as never);

    expect(await provider.collect(ctx)).toEqual({
      pending: [{ purpose: 'email_confirmation', issuedAt: AT, expiresAt: AT }],
    });
    expect(await provider.purge(ID)).toEqual({ deleted: 4 });
  });
});

describe('acceptances, exports and pseudonyms', () => {
  it('acceptances: those of the current consent generation, retained (nothing is purged)', async () => {
    const reset = new Date('2026-01-01T00:00:00.000Z');
    const consents = {
      listFor: vi.fn().mockResolvedValue([
        {
          documentType: 'terms',
          version: '0.1',
          acceptedAt: AT,
          method: 'signup_email',
          extra: 'x',
        },
      ]),
    };
    const whatsapp = {
      historyFor: vi
        .fn()
        .mockResolvedValue([
          { action: 'granted', method: 'privacy_page', textVersion: '0.1', at: AT },
        ]),
    };
    const users = { findById: async () => ({ consentResetAt: reset }) };
    const provider = new AcceptancesPersonalData(
      new PersonalDataRegistry(),
      consents as never,
      whatsapp as never,
      users as never,
    );

    expect(await provider.collect(ctx)).toEqual({
      items: [{ documentType: 'terms', version: '0.1', acceptedAt: AT, method: 'signup_email' }],
      whatsappConsent: {
        answers: [{ action: 'granted', method: 'privacy_page', textVersion: '0.1', at: AT }],
      },
    });
    expect(consents.listFor).toHaveBeenCalledWith(ID, reset);
    expect(provider.models).toEqual([]);
    expect(await provider.purge()).toEqual({ deleted: 0 });
  });

  it('acceptances: an account never reset reads generation null; an unknown account fails', async () => {
    const consents = { listFor: vi.fn().mockResolvedValue([]) };
    const whatsapp = { historyFor: vi.fn().mockResolvedValue([]) };
    const ok = new AcceptancesPersonalData(
      new PersonalDataRegistry(),
      consents as never,
      whatsapp as never,
      { findById: async () => ({}) } as never,
    );
    const missing = new AcceptancesPersonalData(
      new PersonalDataRegistry(),
      consents as never,
      whatsapp as never,
      { findById: async () => null } as never,
    );

    await ok.collect(ctx);
    expect(consents.listFor).toHaveBeenCalledWith(ID, null);
    await expect(missing.collect(ctx)).rejects.toMatchObject({ code: 'USER_NOT_FOUND' });
  });

  it('exports: lists them without the file key; purge deletes each file before its row', async () => {
    const order: string[] = [];
    const entries = [
      {
        id: 'e1',
        userId: ID,
        status: 'ready',
        requestedAt: AT,
        readyAt: AT,
        expiresAt: AT,
        fileKey: 'private/exports/x.json',
      },
      { id: 'e2', userId: ID, status: 'failed', requestedAt: AT },
    ];
    const repo = {
      allOf: vi.fn().mockResolvedValueOnce(entries).mockResolvedValueOnce([]),
      deleteOne: vi.fn(async (id: string) => void order.push(`row:${id}`)),
    };
    const storage = { deleteFile: vi.fn(async (key: string) => (order.push(`file:${key}`), true)) };
    const provider = new DataExportsPersonalData(
      new PersonalDataRegistry(),
      repo as never,
      storage as never,
      new FakeClock(AT),
    );

    expect(JSON.stringify(await provider.collect(ctx))).not.toContain('private/');
    repo.allOf.mockReset().mockResolvedValueOnce(entries).mockResolvedValueOnce([]);
    expect(await provider.purge(ID)).toEqual({ deleted: 2 });
    expect(order).toEqual(['file:private/exports/x.json', 'row:e1', 'row:e2']);
  });

  it('exports: a file that cannot be deleted fails the purge and keeps its row', async () => {
    const repo = {
      allOf: async () => [
        {
          id: 'e1',
          userId: ID,
          status: 'ready',
          requestedAt: AT,
          fileKey: 'private/exports/x.json',
        },
      ],
      deleteOne: vi.fn(),
    };
    const provider = new DataExportsPersonalData(
      new PersonalDataRegistry(),
      repo as never,
      { deleteFile: async () => false } as never,
      new FakeClock(AT),
    );

    await expect(provider.purge(ID)).rejects.toThrow('EXPORT_FILE_DELETE_FAILED');
    expect(repo.deleteOne).not.toHaveBeenCalled();
  });

  it('exports: while a worker is still building one (its lease is live) the purge waits and deletes nothing', async () => {
    const repo = {
      allOf: async () => [
        {
          id: 'e1',
          userId: ID,
          status: 'cancelled',
          requestedAt: AT,
          fileKey: 'private/exports/x.json',
          claimUntil: new Date(AT.getTime() + 60_000),
        },
      ],
      deleteOne: vi.fn(),
    };
    const storage = { deleteFile: vi.fn() };
    const provider = new DataExportsPersonalData(
      new PersonalDataRegistry(),
      repo as never,
      storage as never,
      new FakeClock(AT),
    );

    await expect(provider.purge(ID)).rejects.toMatchObject({ name: 'ExportBuildInProgressError' });
    expect(storage.deleteFile).not.toHaveBeenCalled();
    expect(repo.deleteOne).not.toHaveBeenCalled();
  });

  it('pseudonyms: lists the labels; purge detaches, it does not delete', async () => {
    const service = { detachUser: vi.fn().mockResolvedValue(2) };
    const repository = { labelsOf: async () => [{ journeyId: 'j1', pseudonym: 'p-aa' }] };
    const provider = new ActorPseudonymsPersonalData(
      new PersonalDataRegistry(),
      service as never,
      repository as never,
    );

    expect(await provider.collect(ctx)).toEqual({
      items: [{ journeyId: 'j1', pseudonym: 'p-aa' }],
    });
    expect(await provider.purge(ID)).toEqual({ deleted: 2 });
  });
});

describe('registering', () => {
  it('each provider registers itself under its own name when built', () => {
    const registry = new PersonalDataRegistry();
    new FavoritesPersonalData(registry, {} as never);
    new SavedFiltersPersonalData(registry, {} as never);
    new UsersPersonalData(registry, {} as never);

    expect(registry.providers().map((p) => p.name)).toEqual([
      'favorites',
      'savedFilters',
      'account',
    ]);
    expect(registry.coveredModels()).toEqual(['FavoriteEntity', 'SavedFilterEntity', 'UserEntity']);
  });
});

describe('SPEC-011: office memberships', () => {
  const LEFT = new Date('2026-05-02T09:00:00.000Z');
  const membership = (overrides: object) => ({
    id: '64b000000000000000000a01',
    officeId: '64b000000000000000000b01',
    accountId: ID,
    role: 'member',
    code: 'c0de',
    active: true,
    periods: [{ joinedAt: AT, endedAt: null, endedBy: null, endedHow: null }],
    since: AT,
    ...overrides,
  });

  it('BR-010-10: the office name, the role and the dates of its own, and nothing of a colleague', async () => {
    const memberships = {
      membershipsOfAccount: vi.fn().mockResolvedValue([
        membership({
          active: false,
          periods: [
            {
              joinedAt: AT,
              endedAt: LEFT,
              endedBy: '64b000000000000000000a09', // a colleague's membership: not exported
              endedHow: 'account_closed',
            },
          ],
        }),
        membership({ officeId: '64b000000000000000000b02', role: 'owner' }),
      ]),
    };
    const offices = {
      namesAcrossOwners: vi.fn().mockResolvedValue(new Map([['64b000000000000000000b01', 'Azul']])),
    };
    const provider = new OfficeMembershipsPersonalData(
      new PersonalDataRegistry(),
      memberships as never,
      offices as never,
      new FakeClock(AT),
    );

    expect(await provider.collect(ctx)).toEqual({
      items: [
        { officeName: 'Azul', role: 'member', periods: [{ joinedAt: AT, endedAt: LEFT }] },
        { officeName: null, role: 'owner', periods: [{ joinedAt: AT, endedAt: null }] },
      ],
    });
    expect(memberships.membershipsOfAccount).toHaveBeenCalledWith(ID);
  });

  it('BR-010-16: the purge clears the account on its rows, at the instant of the clock', async () => {
    const memberships = { detachAccount: vi.fn().mockResolvedValue(2) };
    const provider = new OfficeMembershipsPersonalData(
      new PersonalDataRegistry(),
      memberships as never,
      {} as never,
      new FakeClock(LEFT),
    );

    expect(await provider.purge(ID)).toEqual({ deleted: 2 });
    expect(memberships.detachAccount).toHaveBeenCalledWith(ID, LEFT);
  });
});
