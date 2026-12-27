import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { UsersModule } from '../../users/users.module.js';
import { OfficeMembershipsRepository } from './office-memberships.repository.js';
import { OfficeMembershipsStore } from './office-memberships.store.js';
import {
  OfficeMembershipEntity,
  OfficeMembershipSchema,
} from './schemas/office-membership.schema.js';
import { StoredMembershipSource } from './stored-membership.source.js';

/**
 * SPEC-011: the facts authorization reads about offices, today the memberships. Light on purpose
 * (the model, its store and the real source, over UsersModule): the PR that opens offices makes
 * AccessModule import it to bind MEMBERSHIP_SOURCE, and AuthModule imports AccessModule, so anything
 * here that reached AuthModule would be a cycle.
 */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: OfficeMembershipEntity.name, schema: OfficeMembershipSchema },
    ]),
    UsersModule, // whether a colleague's account is closed
  ],
  providers: [OfficeMembershipsRepository, OfficeMembershipsStore, StoredMembershipSource],
  exports: [OfficeMembershipsStore, StoredMembershipSource],
})
export class RelationshipsStoreModule {}
