import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { AuctionsModule } from '../../auctions/auctions.module.js';
import { CommonModule } from '../../common/common.module.js';
import businessConfig from '../../config/business.config.js';
import schedulerConfig from '../../config/scheduler.config.js';
import { EmailModule } from '../../email/email.module.js';
import { FavoritesModule } from '../../favorites/favorites.module.js';
import { PersonalDataRegistryModule } from '../../privacy/registry/personal-data-registry.module.js';
import { NotificationLogsModule } from '../../reminders/notification-logs.module.js';
import { SavedFiltersModule } from '../../saved-filters/saved-filters.module.js';
import { UsersModule } from '../../users/users.module.js';
import { NotificationsModule } from '../notifications.module.js';
import { DigestAccountService } from './digest-account.service.js';
import { DigestComposer } from './digest-composer.service.js';
import { DigestDeliveriesPersonalData } from './digest-deliveries.personal-data.js';
import { DigestDeliveriesRepository } from './digest-deliveries.repository.js';
import { DigestRunService } from './digest-run.service.js';
import { DigestRunsRepository } from './digest-runs.repository.js';
import { DigestJob } from './digest.job.js';
import { DigestDeliveryEntity, DigestDeliverySchema } from './schemas/digest-delivery.schema.js';
import { DigestRunEntity, DigestRunSchema } from './schemas/digest-run.schema.js';

/**
 * SPEC-008 part F (#8): the daily digest. It has no route: a job, the account's row (exported and
 * purged with the account) and the job's run record. It reads what the account follows through each
 * module's job-only service (AR-09, AR-12). Switched off by DIGEST_ENABLED, its default (AR-04);
 * the indexes are built by migration 0022-digest-indexes (AR-29).
 */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: DigestDeliveryEntity.name, schema: DigestDeliverySchema },
      { name: DigestRunEntity.name, schema: DigestRunSchema },
    ]),
    ConfigModule.forFeature(schedulerConfig),
    ConfigModule.forFeature(businessConfig),
    CommonModule, // AR-24: the Clock, and the job executions
    AuctionsModule,
    FavoritesModule,
    SavedFiltersModule,
    NotificationsModule, // BR-008-11: may this account be written to
    NotificationLogsModule, // BR-008-33
    UsersModule,
    EmailModule,
    PersonalDataRegistryModule, // SPEC-010: the rows are exported and purged with the account
  ],
  providers: [
    DigestDeliveriesRepository,
    DigestRunsRepository,
    DigestComposer,
    DigestAccountService,
    DigestRunService,
    DigestJob,
    DigestDeliveriesPersonalData,
  ],
})
export class DigestModule {}
