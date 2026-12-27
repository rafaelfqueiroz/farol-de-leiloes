import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RelationshipsStoreModule } from '../access/relationships/relationships-store.module.js';
import { UsersModule } from '../users/users.module.js';
import { OfficesRepository } from './offices.repository.js';
import { OfficeEntity, OfficeSchema } from './schemas/office.schema.js';
import { StoredAccountOfficesSource } from './stored-account-offices.source.js';
import { StoredOfficeMembersSource } from './stored-office-members.source.js';

/**
 * SPEC-011: the part of offices that other modules will bind: the office's store and the real
 * members and account-offices sources. It imports nothing that reaches AuthModule, because
 * SubscriptionsModule will import it and AuthModule → AccessModule → SubscriptionsModule is already
 * a chain (test/structural/offices-core-module.spec.ts). The routes are in OfficesModule.
 */
@Module({
  imports: [
    MongooseModule.forFeature([{ name: OfficeEntity.name, schema: OfficeSchema }]),
    RelationshipsStoreModule,
    UsersModule,
  ],
  providers: [OfficesRepository, StoredOfficeMembersSource, StoredAccountOfficesSource],
  exports: [
    OfficesRepository, // for OfficesModule only (AR-09)
    StoredOfficeMembersSource,
    StoredAccountOfficesSource,
  ],
})
export class OfficesCoreModule {}
