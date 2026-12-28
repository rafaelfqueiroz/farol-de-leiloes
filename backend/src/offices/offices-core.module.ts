import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RelationshipsStoreModule } from '../access/relationships/relationships-store.module.js';
import { UsersModule } from '../users/users.module.js';
import { OfficeOwnerChange } from './office-owner-change.js';
import { OfficeOwnerChangeRegistry } from './office-owner-change.registry.js';
import { OfficesRepository } from './offices.repository.js';
import { OfficeEntity, OfficeSchema } from './schemas/office.schema.js';
import { StoredAccountOfficesSource } from './stored-account-offices.source.js';
import { StoredOfficeMembersSource } from './stored-office-members.source.js';

/**
 * SPEC-011: the part of offices that needs no request: the office's store, the change of its owner, and
 * the real members and account-offices sources, which other modules will bind. It imports nothing
 * that reaches AuthModule, because SubscriptionsModule imports it, to answer for the plan when the
 * owner changes, and AuthModule → AccessModule → SubscriptionsModule is already a chain
 * (test/structural/offices-core-module.spec.ts). The routes are in OfficesModule.
 */
@Module({
  imports: [
    MongooseModule.forFeature([{ name: OfficeEntity.name, schema: OfficeSchema }]),
    RelationshipsStoreModule,
    UsersModule,
  ],
  providers: [
    OfficesRepository,
    OfficeOwnerChangeRegistry,
    OfficeOwnerChange,
    StoredOfficeMembersSource,
    StoredAccountOfficesSource,
  ],
  exports: [
    OfficesRepository, // for OfficesModule only (AR-09)
    OfficeOwnerChange,
    OfficeOwnerChangeRegistry, // SubscriptionsModule registers with it (BR-012-31)
    StoredOfficeMembersSource,
    StoredAccountOfficesSource,
  ],
})
export class OfficesCoreModule {}
