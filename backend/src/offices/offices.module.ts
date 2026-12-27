import { Module } from '@nestjs/common';
import { RelationshipsStoreModule } from '../access/relationships/relationships-store.module.js';
import { CommonModule } from '../common/common.module.js';
import { PersonalDataRegistryModule } from '../privacy/registry/personal-data-registry.module.js';
import { UsersModule } from '../users/users.module.js';
import { OfficeMembershipsPersonalData } from './office-memberships.personal-data.js';
import { OfficesCoreModule } from './offices-core.module.js';
import {
  OfficeMembersThrottlerGuard,
  OfficeRenameThrottlerGuard,
  OfficesThrottlerModule,
} from './offices-throttler.module.js';
import { OfficesController } from './offices.controller.js';
import { OfficesService } from './offices.service.js';

/**
 * SPEC-011 (#11): advisor offices and their members (ARCHITECTURE §13). While offices are closed no
 * account has a membership the access context can see, so every route here answers FORBIDDEN.
 */
@Module({
  imports: [
    OfficesCoreModule,
    RelationshipsStoreModule,
    UsersModule,
    CommonModule, // AR-24: the Clock
    OfficesThrottlerModule, // SC-04
    PersonalDataRegistryModule, // SPEC-010: the memberships are registered for export and purge
  ],
  controllers: [OfficesController],
  providers: [
    OfficesService,
    OfficeMembershipsPersonalData,
    OfficeMembersThrottlerGuard,
    OfficeRenameThrottlerGuard,
  ],
})
export class OfficesModule {}
