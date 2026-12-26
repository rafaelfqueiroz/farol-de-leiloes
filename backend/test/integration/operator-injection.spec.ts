// Integration: SC-10 against a real MongoDB (Testcontainers, TESTING §2). A request value never
// becomes a MongoDB operator: an operator object ({ $ne: null }, { $gt: '' }) sent where a
// string is expected matches nothing and leaks nothing, and the operators the server itself
// writes ($in, $gte, $lte, $exists ...) still work with sanitizeFilter on, as in production.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { ConfigService } from '@nestjs/config';
import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { Test, type TestingModule } from '@nestjs/testing';
import mongoose, { type Model, Types } from 'mongoose';
import { AuctionsService } from '../../src/auctions/auctions.service.js';
import {
  AuctionEntity,
  AuctionSchema,
  PhaseModality,
} from '../../src/auctions/schemas/auction.schema.js';
import { applyMongooseDefaults } from '../../src/common/mongo/query-safety.js';
import { Clock } from '../../src/common/clock/clock.js';
import { Decimal } from '../../src/common/money/money.js';
import { waitForIndexes } from '../support/model-indexes.js';
import { FakeClock } from '../fakes/fake-clock.js';
import { FavoritesService } from '../../src/favorites/favorites.service.js';
import { FavoriteEntity, FavoriteSchema } from '../../src/favorites/schemas/favorite.schema.js';
import { RemindersService } from '../../src/reminders/reminders.service.js';
import { NotificationPreferencesService } from '../../src/notifications/notification-preferences.service.js';
import {
  ReminderEntity,
  ReminderSchema,
  ReminderState,
} from '../../src/reminders/schemas/reminder.schema.js';
import {
  NotificationLog,
  NotificationLogSchema,
} from '../../src/reminders/schemas/notification-log.schema.js';
import { SavedFiltersService } from '../../src/saved-filters/saved-filters.service.js';
import {
  SavedFilterEntity,
  SavedFilterSchema,
} from '../../src/saved-filters/schemas/saved-filter.schema.js';
import { UserEntity, UserSchema } from '../../src/users/schemas/user.schema.js';
import { credentialVersionOf } from '../../src/users/domain/credential-version.js';
import { UsersService } from '../../src/users/users.service.js';
import { useTestDatabase } from '../support/test-database.js';
import { anAccessContext } from '../fakes/fake-access-sources.js';
import { FavoritesRepository } from '../../src/favorites/favorites.repository.js';
import { SavedFiltersRepository } from '../../src/saved-filters/saved-filters.repository.js';
import { SavedFilterAlertsRepository } from '../../src/saved-filters/saved-filter-alerts.repository.js';
import {
  SavedFilterAlertEntity,
  SavedFilterAlertSchema,
} from '../../src/saved-filters/schemas/saved-filter-alert.schema.js';
import { RemindersRepository } from '../../src/reminders/reminders.repository.js';
import { NotificationLogService } from '../../src/reminders/notification-log.service.js';
import { NotificationLogsRepository } from '../../src/reminders/notification-logs.repository.js';
import { testBusinessConfig, testConfigService } from '../support/test-env.js';
import businessConfig from '../../src/config/business.config.js';

const USER_A = new Types.ObjectId('64b7f0000000000000000a01');
const USER_B = new Types.ObjectId('64b7f0000000000000000b01');
// SPEC-002: services take the request's AccessContext, built by the real factory (AR-13); an
// account id can no longer be an operator object, since only the factory builds a context.
const ctxA = await anAccessContext(USER_A.toHexString());
const ctxB = await anAccessContext(USER_B.toHexString());
const FAR_FUTURE = new Date('2999-01-01T00:00:00.000Z');

// What a hostile client sends in place of a string. The services are typed `string`, so the
// operators arrive through a cast, as they would from an unvalidated body or query.
const NE_NULL = { $ne: null } as unknown as string;
const GT_EMPTY = { $gt: '' } as unknown as string;
const REGEX_ALL = { $regex: '.*' } as unknown as string;

function auction(code: string, overrides: Record<string, unknown> = {}) {
  const phase = {
    modality: PhaseModality.ONLINE_SALES,
    minimumPrice: Types.Decimal128.fromString('100000'),
  };
  return {
    code,
    available: true,
    phases: [phase],
    currentPhase: phase,
    address: { state: 'SP', city: 'Campinas', neighborhood: 'Centro' },
    updatedAt: FAR_FUTURE,
    ...overrides,
  };
}

describe('SC-10: Mongo operator injection (integration)', () => {
  const db = useTestDatabase();
  let moduleRef: TestingModule;
  let auctions: AuctionsService;
  let favorites: FavoritesService;
  let savedFilters: SavedFiltersService;
  let users: UsersService;
  let reminders: RemindersService;

  beforeAll(async () => {
    // The same setting the AppModule applies before its first query.
    applyMongooseDefaults();
    moduleRef = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(db.uri),
        MongooseModule.forFeature([
          { name: AuctionEntity.name, schema: AuctionSchema },
          { name: FavoriteEntity.name, schema: FavoriteSchema },
          { name: SavedFilterEntity.name, schema: SavedFilterSchema },
          { name: SavedFilterAlertEntity.name, schema: SavedFilterAlertSchema },
          { name: UserEntity.name, schema: UserSchema },
          { name: ReminderEntity.name, schema: ReminderSchema },
          { name: NotificationLog.name, schema: NotificationLogSchema },
        ]),
      ],
      providers: [
        AuctionsService,
        FavoritesService,
        FavoritesRepository,
        SavedFiltersService,
        SavedFiltersRepository,
        SavedFilterAlertsRepository,
        UsersService,
        RemindersService,
        RemindersRepository,
        // SPEC-008: the create path asks for the reminder e-mail preference; not what this spec probes
        { provide: NotificationPreferencesService, useValue: { isEmailOn: () => true } },
        NotificationLogsRepository,
        NotificationLogService,
        { provide: Clock, useValue: new FakeClock() },
        { provide: CACHE_MANAGER, useValue: {} },
        { provide: ConfigService, useValue: testConfigService() },
        { provide: businessConfig.KEY, useValue: testBusinessConfig() },
      ],
    }).compile();
    auctions = moduleRef.get(AuctionsService);
    favorites = moduleRef.get(FavoritesService);
    savedFilters = moduleRef.get(SavedFiltersService);
    users = moduleRef.get(UsersService);
    reminders = moduleRef.get(RemindersService);

    const auctionModel = moduleRef.get<Model<AuctionEntity>>(getModelToken(AuctionEntity.name));
    // AR-17: prices are stored as Decimal128.
    const modality = (value: PhaseModality, minimumPrice: string) => {
      const phase = { modality: value, minimumPrice: Types.Decimal128.fromString(minimumPrice) };
      return { phases: [phase], currentPhase: phase };
    };
    await auctionModel.collection.insertMany([
      auction('A1', modality(PhaseModality.ONLINE_SALES, '100000')),
      auction('A2', {
        ...modality(PhaseModality.SFI_AUCTION, '250000.00'),
        address: { state: 'SP', city: 'Santos', neighborhood: 'Gonzaga' },
      }),
      auction('A3', {
        ...modality(PhaseModality.OPEN_BIDDING, '400000'),
        address: { state: 'RJ', city: 'Niteroi', neighborhood: 'Icarai' },
      }),
      auction('A4-unavailable', { available: false }),
    ]);

    const favoriteModel = moduleRef.get<Model<FavoriteEntity>>(getModelToken(FavoriteEntity.name));
    await favoriteModel.collection.insertMany([
      { userId: USER_A, auctionCode: 'A1', createdAt: FAR_FUTURE, updatedAt: FAR_FUTURE },
      { userId: USER_B, auctionCode: 'A2', createdAt: FAR_FUTURE, updatedAt: FAR_FUTURE },
    ]);

    const savedFilterModel = moduleRef.get<Model<SavedFilterEntity>>(
      getModelToken(SavedFilterEntity.name),
    );
    // AR-15: duplicates and limits are refused by the unique indexes, so wait for them (#242).
    await waitForIndexes(favoriteModel, savedFilterModel);
    await savedFilterModel.collection.insertOne({
      userId: USER_B,
      name: 'Casas em SP',
      // every filter has its key and place since the AR-28 contract (migration 0019)
      nameKey: 'casas em sp',
      slot: 1,
      filters: {},
      createdAt: FAR_FUTURE,
      updatedAt: FAR_FUTURE,
    });
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  describe('AuctionsService', () => {
    it('findByCode finds nothing for an operator object, and the auction for its code', async () => {
      await expect(auctions.findByCode(NE_NULL)).resolves.toBeNull();
      await expect(auctions.findByCode(REGEX_ALL)).resolves.toBeNull();
      await expect(auctions.findByCode('A1')).resolves.toMatchObject({ code: 'A1' });
      // BR-004-17: a property that left the list is still reachable by its number.
      await expect(auctions.findByCode('A4-unavailable')).resolves.toMatchObject({
        available: false,
        active: false,
      });
    });

    it('findDocumentByCode finds nothing for an operator object', async () => {
      await expect(auctions.findDocumentByCode(NE_NULL)).resolves.toBeNull();
      await expect(auctions.findDocumentByCode(GT_EMPTY)).resolves.toBeNull();
      await expect(auctions.findDocumentByCode('A1')).resolves.toMatchObject({ code: 'A1' });
    });

    it('findForReminder finds by property number only: never by a document id, never an operator', async () => {
      const auctionModel = moduleRef.get<Model<AuctionEntity>>(getModelToken(AuctionEntity.name));
      const id = new Types.ObjectId('64b7f0000000000000000d01');
      await auctionModel.collection.insertOne(auction('id-lookup', { _id: id, available: false }));

      // AR-09: the service owns the reminder lookup, including unavailable auctions. SPEC-007
      // AR-28 contract: the previous release's lookup by document id is gone.
      await expect(auctions.findForReminder('id-lookup')).resolves.toMatchObject({
        id,
        auction: { code: 'id-lookup', available: false },
      });
      await expect(auctions.findForReminder(id.toString())).resolves.toBeNull();
      await expect(auctions.findForReminder(NE_NULL)).resolves.toBeNull();
      await expect(auctions.findForReminder(GT_EMPTY)).resolves.toBeNull();
    });

    it('query refuses an operator object in any filter, leaking no auction', async () => {
      const page = { page: 1, pageSize: 20 };
      const refused = { code: 'VALIDATION_FAILED' };

      await expect(auctions.query({ state: NE_NULL }, page)).rejects.toMatchObject(refused);
      await expect(auctions.query({ city: REGEX_ALL }, page)).rejects.toMatchObject(refused);
      await expect(auctions.query({ city: ['Campinas', NE_NULL] }, page)).rejects.toMatchObject(
        refused,
      );
      await expect(auctions.query({ neighborhood: GT_EMPTY }, page)).rejects.toMatchObject(refused);
      await expect(auctions.query({ modality: NE_NULL }, page)).rejects.toMatchObject(refused);
      await expect(auctions.query({ propertyType: NE_NULL }, page)).rejects.toMatchObject(refused);
      await expect(auctions.query({ paymentMethods: [NE_NULL] }, page)).rejects.toMatchObject(
        refused,
      );
      await expect(auctions.query({ occupancy: NE_NULL }, page)).rejects.toMatchObject(refused);
      await expect(auctions.query({ sort: NE_NULL }, page)).rejects.toMatchObject(refused);
      await expect(
        auctions.query({ minDiscount: NE_NULL as unknown as Decimal }, page),
      ).rejects.toMatchObject(refused);
      await expect(
        auctions.query({ minPrice: NE_NULL as unknown as Decimal }, page),
      ).rejects.toMatchObject(refused);
      await expect(
        auctions.query({ maxPrice: new Decimal(Number.NaN) }, page),
      ).rejects.toMatchObject(refused);
    });

    it('query keeps the server-built operators working with sanitizeFilter on', async () => {
      const codes = async (filters: Parameters<AuctionsService['query']>[0]) =>
        (await auctions.query(filters, { page: 1, pageSize: 20 })).items
          .map((item) => item.code)
          .sort();

      await expect(codes({})).resolves.toEqual(['A1', 'A2', 'A3']);
      await expect(codes({ state: 'sp' })).resolves.toEqual(['A1', 'A2']);
      // SPEC-005 BR-005-07: the stored text, exactly: a prefix or another case matches nothing.
      await expect(codes({ city: 'Campinas' })).resolves.toEqual(['A1']);
      await expect(codes({ city: 'camp' })).resolves.toEqual([]);
      await expect(codes({ city: 'CAMPINAS' })).resolves.toEqual([]);
      await expect(codes({ city: ['Campinas', 'Santos'] })).resolves.toEqual(['A1', 'A2']);
      await expect(codes({ neighborhood: ['Centro', 'Icarai'] })).resolves.toEqual(['A1', 'A3']);
      await expect(codes({ modality: PhaseModality.SFI_AUCTION })).resolves.toEqual(['A2']);
      await expect(
        codes({ modality: [PhaseModality.SFI_AUCTION, PhaseModality.OPEN_BIDDING] }),
      ).resolves.toEqual(['A2', 'A3']);
      const reais = (value: string) => new Decimal(value);
      await expect(
        codes({ minPrice: reais('200000'), maxPrice: reais('300000') }),
      ).resolves.toEqual(['A2']);
      await expect(codes({ minPrice: reais('300000') })).resolves.toEqual(['A3']);
      await expect(codes({ maxPrice: reais('100000') })).resolves.toEqual(['A1']);
      // Inclusive bounds, compared by value: 100000.00 equals a stored 100000.
      await expect(
        codes({ minPrice: reais('100000.00'), maxPrice: reais('250000') }),
      ).resolves.toEqual(['A1', 'A2']);
      await expect(codes({ minPrice: reais('250000.01') })).resolves.toEqual(['A3']);
    });

    it('treats a city with regex metacharacters as literal text', async () => {
      const page = await auctions.query({ city: '.*' }, { page: 1, pageSize: 20 });

      expect(page.total).toBe(0);
    });

    it('findByCodes and findActiveCodes keep their $in lookups', async () => {
      const found = await auctions.findByCodes(['A1', 'A2', 'A4-unavailable']);

      expect(found.map((item) => item.code).sort()).toEqual(['A1', 'A2', 'A4-unavailable']);
      await expect(auctions.findActiveCodes(['A1', 'A4-unavailable'])).resolves.toEqual(
        new Set(['A1']),
      );
    });
  });

  describe('FavoritesService.findOne', () => {
    it('matches an exact pair and never an operator object (AR-12)', async () => {
      await expect(favorites.findOne(ctxA, 'A1')).resolves.toMatchObject({
        auctionCode: 'A1',
      });
      await expect(favorites.findOne(ctxA, NE_NULL)).resolves.toBeNull();
      await expect(favorites.findOne(ctxA, REGEX_ALL)).resolves.toBeNull();
      // Another user's favorite is not reachable by widening either value.
      await expect(favorites.findOne(ctxA, 'A2')).resolves.toBeNull();
    });
  });

  describe('SavedFiltersService', () => {
    it('does not read another user as a duplicate through an operator name (AR-12)', async () => {
      // A's name is an operator object: with sanitizeFilter it equals nothing, so the save goes
      // on instead of tripping over B's "Casas em SP". Mongoose then refuses the non-string name.
      await expect(savedFilters.create(ctxA, GT_EMPTY, {})).rejects.not.toMatchObject({
        code: 'SAVED_FILTER_NAME_TAKEN',
      });
    });

    it('counts and lists only the caller, and still detects a real duplicate', async () => {
      const own = await savedFilters.findPage(ctxB, { page: 1, pageSize: 20 });
      const other = await savedFilters.findPage(ctxA, { page: 1, pageSize: 20 });

      expect(own.total).toBe(1);
      expect(other.total).toBe(0);
      await expect(savedFilters.create(ctxB, 'Casas em SP', {})).rejects.toMatchObject({
        code: 'SAVED_FILTER_NAME_TAKEN',
      });
    });
  });

  describe('the alert switch (SPEC-008)', () => {
    it('reads an operator-shaped id as no filter at all, never as another account’s filter', async () => {
      const forged = { $ne: null } as unknown as string;

      await expect(savedFilters.setAlerts(ctxA, forged, true)).rejects.toMatchObject({
        code: 'SAVED_FILTER_NOT_FOUND',
      });
      await expect(savedFilters.setAlerts(ctxA, forged, false)).rejects.toMatchObject({
        code: 'SAVED_FILTER_NOT_FOUND',
      });
    });
  });

  describe('RemindersService', () => {
    const REMINDER_ID = new Types.ObjectId('64b7f0000000000000000c01');

    it('creates by property number and changes the lead time through AuctionsService (AR-09)', async () => {
      const userId = new Types.ObjectId('64b7f0000000000000000e01');
      const auctionId = new Types.ObjectId('64b7f0000000000000000e02');
      const userModel = moduleRef.get<Model<UserEntity>>(getModelToken(UserEntity.name));
      const auctionModel = moduleRef.get<Model<AuctionEntity>>(getModelToken(AuctionEntity.name));
      await userModel.collection.insertOne({
        _id: userId,
        name: 'Reminder Test Account',
        email: 'reminder@example.test',
        emailVerified: true,
        providers: ['local'],
      });
      await auctionModel.collection.insertOne(
        auction('reminder-lookup', {
          _id: auctionId,
          // a round the reminder is for (SPEC-007 BR-007-13)
          rounds: [
            { label: '1º Leilão', minimumPrice: null, date: new Date('2026-01-20T13:00:00.000Z') },
          ],
          phases: [{ modality: PhaseModality.SFI_AUCTION, phaseDates: [FAR_FUTURE] }],
        }),
      );
      const ctxReminder = await anAccessContext(userId.toHexString());
      const dto = { auctionCode: 'reminder-lookup', roundLabel: '1º Leilão', leadMinutes: 1440 };

      const created = await reminders.create(ctxReminder, dto);
      expect(created.auction).toMatchObject({ _id: auctionId, code: 'reminder-lookup' });

      // 20/01 13:00Z minus 60 minutes.
      const updated = await reminders.update(ctxReminder, created._id.toString(), {
        leadMinutes: 60,
      });
      expect(updated.sendAt).toEqual(new Date('2026-01-20T12:00:00.000Z'));
      // a document id is not a property number any more (AR-28 contract), nor is an operator
      for (const invalid of ['not-an-id', auctionId.toString(), NE_NULL]) {
        await expect(
          reminders.create(ctxReminder, { ...dto, auctionCode: invalid }),
        ).rejects.toMatchObject({ code: 'AUCTION_NOT_FOUND' });
      }
    });

    it('getDueReminders keeps its $lte filter; findOne never reads an operator id', async () => {
      const reminderModel = moduleRef.get<Model<ReminderEntity>>(
        getModelToken(ReminderEntity.name),
      );
      await reminderModel.collection.insertMany([
        {
          _id: REMINDER_ID,
          userId: USER_A,
          auction: new Types.ObjectId(),
          sendAt: new Date('2000-01-01T00:00:00.000Z'),
          state: ReminderState.SCHEDULED,
        },
        {
          userId: USER_A,
          auction: new Types.ObjectId(),
          sendAt: FAR_FUTURE,
          state: ReminderState.SCHEDULED,
        },
      ]);

      const due = await reminders.getDueReminders();

      expect(due.map((reminder) => reminder._id.toString())).toEqual([REMINDER_ID.toString()]);
      await expect(reminders.findOne(ctxA, NE_NULL)).rejects.toThrow();
      await expect(reminders.findOne(ctxB, REMINDER_ID.toString())).rejects.toMatchObject({
        code: 'REMINDER_NOT_FOUND',
      });
    });
  });

  describe('UsersService', () => {
    it('findByEmail and findByGoogleId never match an operator object', async () => {
      const created = await users.createLocalAccount(
        {
          email: 'ana.teste@example.test',
          name: 'Ana Teste',
          password: 'senha-de-teste-1',
        },
        new Date(),
      );
      // The sign-up flow activates the account once its consent records exist (BR-010-01); the
      // specs below write to a living account.
      await users.activateAccount(created._id.toString());

      await expect(users.findByGoogleId(NE_NULL)).resolves.toBeNull();
      await expect(users.findByEmail('ana.teste@example.test')).resolves.toMatchObject({
        name: 'Ana Teste',
      });
    });

    it('update writes only the whitelisted fields and never an operator from the body', async () => {
      const user = await users.findByEmail('ana.teste@example.test');
      const id = user?._id.toString() ?? '';

      // A body carrying operators and a field the DTO does not name: none of it is applied.
      const hostile = {
        name: 'Ana Souza',
        $unset: { email: '' },
        $set: { role: 'admin' },
        status: 'closed',
      } as unknown as Parameters<UsersService['update']>[1];
      const updated = await users.update(id, hostile);

      expect(updated.name).toBe('Ana Souza');
      expect(updated.email).toBe('ana.teste@example.test');
      // SC-10: the operator was applied to nothing: the stored document has no `role` at all.
      const stored = await moduleRef
        .get<Model<UserEntity>>(getModelToken(UserEntity.name))
        .collection.findOne({ email: 'ana.teste@example.test' });
      expect(stored).not.toHaveProperty('role');
      expect(updated.status).toBe('active');
    });

    it('update ignores a field whose value is an object instead of text', async () => {
      const user = await users.findByEmail('ana.teste@example.test');
      const id = user?._id.toString() ?? '';

      const updated = await users.update(id, {
        phone: { $ne: null } as unknown as string,
      });

      expect(updated.phone).toBeUndefined();
    });

    it('password changes go through changePassword, not update', async () => {
      const user = await users.findByEmail('ana.teste@example.test');
      const id = user?._id.toString() ?? '';

      await users.changePassword(id, 'outra-senha-de-teste', credentialVersionOf(user ?? {}));

      await expect(
        users.validatePassword('ana.teste@example.test', 'outra-senha-de-teste'),
      ).resolves.toMatchObject({ name: 'Ana Souza' });
    });

    it('update answers USER_NOT_FOUND for an id that matches no one', async () => {
      await expect(
        users.update(new Types.ObjectId().toString(), { name: 'Ninguem' }),
      ).rejects.toMatchObject({ code: 'USER_NOT_FOUND' });
    });
  });

  // SC-10, GHSA-25v4-hrwm-qj9f (#255): mongoose up to 9.12.1 refused only $where, $expr,
  // $jsonSchema and $text at the top of a filter and passed every other `$` key through
  // unchecked, so MongoDB's internal match expressions ($_internalSchemaXor,
  // $_internalSchemaCond) smuggled $ne / $regex past sanitizeFilter. 9.12.2 makes sanitizeFilter
  // refuse every top-level `$` key but $and / $or / $nor, and its cast passes unknown top-level
  // operators through WITHOUT the strictQuery check, so sanitizeFilter is the ONLY guard against
  // them (strictQuery: 'throw' still refuses an unknown path such as `{ nope: 1 }`). Our code
  // never spreads a request into a filter (SC-10); these specs prove the connection settings
  // still hold when a filter's KEYS come from a request, in the advisory's own shape
  // (`findOne(req.body)`).
  describe('internal top-level operators in a request-shaped filter (GHSA-25v4-hrwm-qj9f)', () => {
    const VICTIM = { email: 'xor.victim@example.test', password: 'hash-de-teste' };
    let userModel: Model<UserEntity>;

    beforeAll(async () => {
      userModel = moduleRef.get<Model<UserEntity>>(getModelToken(UserEntity.name));
      await userModel.collection.insertOne({
        ...VICTIM,
        name: 'Xor Victim',
        emailVerified: true,
        providers: ['local'],
      });
    });

    // What a hostile body carries: the right email, and a sub-filter on the password that would
    // match without knowing it ($ne) or leak it one character at a time ($regex).
    const KNOWS_NO_PASSWORD = { password: { $ne: null } };
    const STARTS_WITH_H = { password: { $regex: '^h' } };
    const XOR_BODY = {
      email: VICTIM.email,
      $_internalSchemaXor: [KNOWS_NO_PASSWORD, { $alwaysFalse: 1 }],
    };
    // $nor of (P xor true) is P again, so the oracle hides one level down in a logical operator.
    const NOR_BODY = {
      email: VICTIM.email,
      $nor: [{ $_internalSchemaXor: [STARTS_WITH_H, { $alwaysTrue: 1 }] }],
    };
    const hostileBodies: [string, Record<string, unknown>][] = [
      ['$_internalSchemaXor', XOR_BODY],
      [
        '$_internalSchemaXor as a $regex oracle',
        { email: VICTIM.email, $_internalSchemaXor: [STARTS_WITH_H, { $alwaysFalse: 1 }] },
      ],
      [
        '$_internalSchemaCond',
        {
          email: VICTIM.email,
          $_internalSchemaCond: [KNOWS_NO_PASSWORD, { $alwaysTrue: 1 }, { $alwaysFalse: 1 }],
        },
      ],
      [
        '$_internalSchemaXor inside $and',
        {
          $and: [
            { email: VICTIM.email },
            { $_internalSchemaXor: [KNOWS_NO_PASSWORD, { $alwaysFalse: 1 }] },
          ],
        },
      ],
      [
        '$_internalSchemaXor inside $or',
        { $or: [{ $_internalSchemaXor: [KNOWS_NO_PASSWORD, { $alwaysFalse: 1 }] }] },
      ],
      ['$_internalSchemaXor inside $nor', NOR_BODY],
    ];
    // The refusal must come from sanitizeFilter itself, the guard the advisory broke, never from
    // some other error that happens to stop the query.
    const SANITIZE_FILTER_REFUSAL = /is not allowed with sanitizeFilter/;

    type Outcome = { matched: unknown } | { refused: unknown };
    const attempt = (body: Record<string, unknown>) =>
      userModel
        .findOne(body)
        .lean()
        .exec()
        .then(
          (doc): Outcome => ({ matched: doc }),
          (error: unknown): Outcome => ({ refused: error }),
        );

    it.each(hostileBodies)('MongoDB itself matches %s', async (_, body) => {
      // The fixture is a real bypass: the driver applies neither Mongoose guard, so every body
      // matches the victim without the password, and each refusal below is not vacuous. `find`,
      // not `findOne`: the $or body carries no email, so other users in the collection match too.
      await expect(userModel.collection.find(body).toArray()).resolves.toContainEqual(
        expect.objectContaining({ email: VICTIM.email }),
      );
    });

    it.each(hostileBodies)('production settings refuse %s with sanitizeFilter', async (_, body) => {
      const outcome = await attempt(body);

      expect(outcome).not.toHaveProperty('matched');
      expect(outcome).toEqual({ refused: expect.any(mongoose.Error) });
      expect((outcome as { refused: Error }).refused.message).toMatch(SANITIZE_FILTER_REFUSAL);
    });

    it('a plain operator value is still never read as an operator', async () => {
      // sanitizeFilter wraps it in $eq, and the string path then refuses the object outright.
      await expect(
        userModel
          .findOne({ email: VICTIM.email, ...KNOWS_NO_PASSWORD })
          .lean()
          .exec(),
      ).rejects.toBeInstanceOf(mongoose.Error.CastError);
    });
  });
});
