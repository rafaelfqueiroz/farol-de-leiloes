import { Module } from '@nestjs/common';
import { RelationshipsStoreModule } from '../access/relationships/relationships-store.module.js';
import { CommonModule } from '../common/common.module.js';
import { EmailModule } from '../email/email.module.js';
import { AccountClosureRegistryModule } from '../privacy/registry/account-closure-registry.module.js';
import { PersonalDataRegistryModule } from '../privacy/registry/personal-data-registry.module.js';
import { NotificationLogsModule } from '../reminders/notification-logs.module.js';
import { UsersModule } from '../users/users.module.js';
import { OfficeOwnershipService } from './office-ownership.service.js';
import { OfficeMembershipsPersonalData } from './office-memberships.personal-data.js';
import { OfficesCoreModule } from './offices-core.module.js';
import {
  OfficeMembersThrottlerGuard,
  OfficeOwnerRequestThrottlerGuard,
  OfficeRenameThrottlerGuard,
  OfficesThrottlerModule,
} from './offices-throttler.module.js';
import { OfficesClosureGuard } from './offices-closure-guard.js';
import { OfficesClosureHook } from './offices-closure-hook.js';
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
    EmailModule, // the request to take an office over (BR-011-39)
    NotificationLogsModule, // SPEC-008 BR-008-33: that e-mail is logged
    AccountClosureRegistryModule, // SPEC-010: the closure of a member's account (BR-011-40)
    PersonalDataRegistryModule, // SPEC-010: the memberships are registered for export and purge
  ],
  controllers: [OfficesController],
  providers: [
    OfficesService,
    OfficeOwnershipService,
    OfficesClosureGuard,
    OfficesClosureHook,
    OfficeMembershipsPersonalData,
    OfficeMembersThrottlerGuard,
    OfficeOwnerRequestThrottlerGuard,
    OfficeRenameThrottlerGuard,
  ],
})
export class OfficesModule {}
