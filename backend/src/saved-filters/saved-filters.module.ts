import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import businessConfig from '../config/business.config.js';
import { SavedFiltersController } from './saved-filters.controller.js';
import { SavedFiltersRepository } from './saved-filters.repository.js';
import { SavedFiltersService } from './saved-filters.service.js';
import { SavedFiltersJobReader } from './saved-filters-job-reader.service.js';
import { SavedFilterAlertsJobWriter } from './saved-filter-alerts-job-writer.service.js';
import { SavedFilterAlertsRepository } from './saved-filter-alerts.repository.js';
import {
  SavedFilterAlertEntity,
  SavedFilterAlertSchema,
} from './schemas/saved-filter-alert.schema.js';
import { SavedFilterAlertsPersonalData } from './saved-filter-alerts.personal-data.js';
import { AuctionsModule } from '../auctions/auctions.module.js';
import { CommonModule } from '../common/common.module.js';
import {
  SavedFiltersAccountThrottlerGuard,
  SavedFiltersThrottlerModule,
} from './saved-filters-throttler.module.js';
import { SavedFilterEntity, SavedFilterSchema } from './schemas/saved-filter.schema.js';
import { SavedFiltersPersonalData } from './saved-filters.personal-data.js';
import { PersonalDataRegistryModule } from '../privacy/registry/personal-data-registry.module.js';

@Module({
  imports: [
    ConfigModule.forFeature(businessConfig),
    MongooseModule.forFeature([
      { name: SavedFilterEntity.name, schema: SavedFilterSchema },
      { name: SavedFilterAlertEntity.name, schema: SavedFilterAlertSchema },
    ]),
    AuctionsModule, // AR-09: the search's own matching read (BR-008-15), through its export
    CommonModule, // the injected Clock (AR-24)
    SavedFiltersThrottlerModule, // SC-04: a per-account limit on the alert switch
    PersonalDataRegistryModule, // SPEC-010: registered for export and purge
  ],
  controllers: [SavedFiltersController],
  providers: [
    SavedFiltersService,
    SavedFiltersRepository,
    SavedFilterAlertsRepository,
    SavedFiltersAccountThrottlerGuard,
    SavedFiltersPersonalData,
    SavedFilterAlertsPersonalData,
    SavedFiltersJobReader,
    SavedFilterAlertsJobWriter,
  ],
  // SPEC-008: the digest's read and write, for jobs only (AR-09, AR-12)
  exports: [SavedFiltersJobReader, SavedFilterAlertsJobWriter],
})
export class SavedFiltersModule {}
