// SPEC-011 (#11): offices as the specs need them while production keeps them closed. `createOfficesApp`
// is the isolation harness with the offices module and the REAL membership source bound in place of the
// fake one; `officeFixtures` gives any test app offices and members, written the way the product
// writes them: one transaction for the office and its owner's membership.
import { Global, Module, type ModuleMetadata } from '@nestjs/common';
import type { TestingModule, TestingModuleBuilder } from '@nestjs/testing';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { type ClientSession, type Connection, type mongo, Types } from 'mongoose';
import type { OfficeRole } from '../../src/access/domain/personas.js';
import {
  OfficeMembershipsStore,
  type StoredMembership,
} from '../../src/access/relationships/office-memberships.store.js';
import { RelationshipsStoreModule } from '../../src/access/relationships/relationships-store.module.js';
import { StoredMembershipSource } from '../../src/access/relationships/stored-membership.source.js';
import { MEMBERSHIP_SOURCE } from '../../src/access/sources/membership.source.js';
import { OfficesModule } from '../../src/offices/offices.module.js';
import { OfficesRepository } from '../../src/offices/offices.repository.js';
import { createIsolationApp, type IsolationApp } from '../isolation/support/isolation-app.js';
import { waitForIndexes } from './model-indexes.js';
import type { TestDatabase } from './test-database.js';

/** AccessModule does not import the store yet; global, so that the override can inject from it. */
@Global()
@Module({ imports: [RelationshipsStoreModule], exports: [RelationshipsStoreModule] })
class GlobalRelationshipsModule {}

export interface OfficesApp extends IsolationApp {
  readonly offices: OfficeFixtures;
}

export async function createOfficesApp(
  db: TestDatabase,
  env: Record<string, string> = {},
  /** More feature modules, for what a person keeps outside the office. */
  imports: NonNullable<ModuleMetadata['imports']> = [],
  /** More providers to replace, e.g. the payment provider with a fake (TS-07). */
  customize: (builder: TestingModuleBuilder) => TestingModuleBuilder = (builder) => builder,
): Promise<OfficesApp> {
  const app = await createIsolationApp(
    db,
    [OfficesModule, GlobalRelationshipsModule, ...imports],
    env,
    undefined,
    (builder) =>
      customize(
        builder.overrideProvider(MEMBERSHIP_SOURCE).useFactory({
          factory: (store: OfficeMembershipsStore) => new StoredMembershipSource(store),
          inject: [OfficeMembershipsStore],
        }),
      ),
  );
  return { ...app, offices: await officeFixtures(app.harness.moduleRef) };
}

export interface OfficeFixtures {
  readonly store: OfficeMembershipsStore;
  readonly repository: OfficesRepository;
  /** The raw collection: what is really stored. */
  readonly memberships: mongo.Collection;
  transaction<T>(work: (session: ClientSession) => Promise<T>): Promise<T>;
  /** A new office with this account as its owner; answers the office id. */
  create(name: string, owner: { id: string }, at?: Date): Promise<string>;
  /** The account joins the office. Throws when the account may not have a relationship. */
  join(
    officeId: string,
    account: { id: string },
    options?: { role?: OfficeRole; at?: Date },
  ): Promise<StoredMembership>;
  /**
   * Ends the account's active membership straight in the database, the owner's too, which no route
   * does. The routes that end one are in test/integration/offices-changes-api.spec.ts.
   */
  end(account: { id: string }, at?: Date): Promise<void>;
}

const JOINED = new Date('2099-01-10T12:00:00.000Z');

export async function officeFixtures(moduleRef: TestingModule): Promise<OfficeFixtures> {
  const store = moduleRef.get(OfficeMembershipsStore, { strict: false });
  const repository = moduleRef.get(OfficesRepository, { strict: false });
  const connection = moduleRef.get<Connection>(getConnectionToken(), { strict: false });
  const memberships = moduleRef.get(getModelToken('OfficeMembershipEntity'), { strict: false });
  await waitForIndexes(
    memberships,
    moduleRef.get(getModelToken('OfficeEntity'), { strict: false }),
  );
  const transaction = <T>(work: (session: ClientSession) => Promise<T>) =>
    connection.transaction(work);
  return {
    store,
    repository,
    memberships: connection.collection('officeMemberships'),
    transaction,
    create: (name, owner, at = JOINED) =>
      transaction(async (session) => {
        const subscriptionRef = new Types.ObjectId().toHexString();
        const officeId = await repository.createByFirstPayment({ name, subscriptionRef }, session);
        await store.join({ officeId, accountId: owner.id, role: 'owner', at }, session);
        return officeId;
      }),
    join: (officeId, account, { role = 'member', at = JOINED } = {}) =>
      transaction((session) => store.join({ officeId, accountId: account.id, role, at }, session)),
    end: async (account, at = JOINED) => {
      await connection
        .collection('officeMemberships')
        .updateOne(
          { userId: new Types.ObjectId(account.id), status: 'active' },
          { $set: { status: 'ended', 'periods.$[open].endedAt': at } },
          { arrayFilters: [{ 'open.endedAt': { $exists: false } }] },
        );
    },
  };
}
