// SPEC-008 BR-008-33: the delivery log, in a module of its own so that any sender (the reminders
// scheduler, the account e-mails of auth) records its attempts without depending on the reminders
// feature. It imports nothing but the registry, so it makes no cycle.
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { PersonalDataRegistryModule } from '../privacy/registry/personal-data-registry.module.js';
import { NotificationLogService } from './notification-log.service.js';
import { NotificationLogsRepository } from './notification-logs.repository.js';
import { NotificationLogsPersonalData } from './notification-logs.personal-data.js';
import { NotificationLog, NotificationLogSchema } from './schemas/notification-log.schema.js';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: NotificationLog.name, schema: NotificationLogSchema }]),
    PersonalDataRegistryModule, // SPEC-010: the log is registered for export and purge
  ],
  providers: [NotificationLogsRepository, NotificationLogService, NotificationLogsPersonalData],
  exports: [NotificationLogService], // AR-09: the repository stays inside
})
export class NotificationLogsModule {}
