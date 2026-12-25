import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { PersonalDataRegistryModule } from '../privacy/registry/personal-data-registry.module.js';
import { UsersModule } from '../users/users.module.js';
import { NotificationEligibilityService } from './notification-eligibility.service.js';
import { NotificationPreferencesController } from './notification-preferences.controller.js';
import { NotificationPreferencesPersonalData } from './notification-preferences.personal-data.js';
import { NotificationPreferencesRepository } from './notification-preferences.repository.js';
import { NotificationPreferencesService } from './notification-preferences.service.js';
import { PreferenceOffEffects } from './preference-off-effects.js';
import {
  NotificationsAccountThrottlerGuard,
  NotificationsThrottlerModule,
} from './notifications-throttler.module.js';
import {
  NotificationPreferenceEntity,
  NotificationPreferenceSchema,
} from './schemas/notification-preference.schema.js';
import { WhatsAppService } from './whatsapp.service.js';

@Module({
  imports: [
    ConfigModule,
    MongooseModule.forFeature([
      { name: NotificationPreferenceEntity.name, schema: NotificationPreferenceSchema },
    ]),
    UsersModule,
    NotificationsThrottlerModule, // SC-04: a per-account limit on the preference writes
    PersonalDataRegistryModule, // SPEC-010: registered for export and purge
  ],
  controllers: [NotificationPreferencesController],
  providers: [
    WhatsAppService,
    NotificationsAccountThrottlerGuard,
    NotificationPreferencesRepository,
    NotificationPreferencesService,
    NotificationEligibilityService,
    NotificationPreferencesPersonalData,
    PreferenceOffEffects,
  ],
  // SPEC-008: a module that sends checks eligibility; one whose records a turned-off event ends
  // registers the effect.
  exports: [
    WhatsAppService,
    NotificationEligibilityService,
    NotificationPreferencesService,
    PreferenceOffEffects,
  ],
})
export class NotificationsModule {}
