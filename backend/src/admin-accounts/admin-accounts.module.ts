import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AdminAccessModule } from '../admin-access/admin-access.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { CommonModule } from '../common/common.module.js';
import { PrivacyRightsModule } from '../privacy/rights/privacy-rights.module.js';
import { AccountClosureRegistryModule } from '../privacy/registry/account-closure-registry.module.js';
import { PersonalDataRegistryModule } from '../privacy/registry/personal-data-registry.module.js';
import { RemindersModule } from '../reminders/reminders.module.js';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module.js';
import { UsersModule } from '../users/users.module.js';
import { AccountStatusEventsRepository } from './account-status-events.repository.js';
import { AccountStatusReasonsPersonalData } from './account-status-reasons.personal-data.js';
import { AccountStatusReasonsRepository } from './account-status-reasons.repository.js';
import { AccountStatusService } from './account-status.service.js';
import {
  AccountCloseThrottlerGuard,
  AccountSearchThrottlerGuard,
  AdminAccountsThrottlerModule,
} from './admin-accounts-throttler.module.js';
import { AdminAccountsController } from './admin-accounts.controller.js';
import { AdminAccountsService } from './admin-accounts.service.js';
import { ACCOUNT_OFFICES_SOURCE, NoAccountOfficesSource } from './ports/account-offices.source.js';
import {
  AccountStatusEventEntity,
  AccountStatusEventSchema,
} from './schemas/account-status-event.schema.js';
import {
  AccountStatusReasonEntity,
  AccountStatusReasonSchema,
} from './schemas/account-status-reason.schema.js';

/**
 * SPEC-009 BR-009-13..BR-009-21 (#9): account administration. The admin searches accounts, opens an
 * account record and deactivates or reactivates an account; every search and view is logged
 * (AdminAccessModule's AccountLookupLogger) and every status change is recorded in the insert-only
 * `accountStatusEvents`, its reason or note apart in `accountStatusReasons`, which the purge of the
 * account deletes (BR-010-15; indexes built by migration 0014-account-status-events-indexes, AR-29).
 *
 * ACCOUNT_OFFICES_SOURCE is SPEC-011's seam (the names of the offices an account belongs to). The
 * real one, StoredAccountOfficesSource (offices/), is not bound until offices open: the default knows
 * no office. It is bound HERE and not in AccessModule: it names offices and grants nothing.
 */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: AccountStatusEventEntity.name, schema: AccountStatusEventSchema },
      { name: AccountStatusReasonEntity.name, schema: AccountStatusReasonSchema },
    ]),
    UsersModule,
    AuthModule, // AuthService.endAllSessionsAndLinks: the sessions of a deactivated account
    AdminAccessModule, // AccountLookupLogger (BR-009-14); SupportGrantService.endAllOfAdmin (BR-002-26)
    RemindersModule, // RemindersService.cancelDueOfAccount: BR-009-17
    SubscriptionsModule, // SubscriptionsService.displayedPlanOfAccount: BR-009-13
    CommonModule, // AR-24: the Clock
    AdminAccountsThrottlerModule, // SC-04: a per-account limit on searching
    PersonalDataRegistryModule, // SPEC-010: the purge deletes the reasons written about an account
    AccountClosureRegistryModule, // what may refuse a closure (BR-009-22)
    PrivacyRightsModule, // AccountClosureService.applyClosureEffects: closing on the holder's request (BR-009-22)
  ],
  controllers: [AdminAccountsController],
  providers: [
    AccountSearchThrottlerGuard,
    AccountCloseThrottlerGuard,
    AccountStatusEventsRepository,
    AccountStatusReasonsRepository,
    AccountStatusReasonsPersonalData,
    AccountStatusService,
    AdminAccountsService,
    { provide: ACCOUNT_OFFICES_SOURCE, useClass: NoAccountOfficesSource },
  ],
})
export class AdminAccountsModule {}
