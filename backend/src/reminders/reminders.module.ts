import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ConfigModule } from '@nestjs/config';
import { RemindersController } from './reminders.controller.js';
import {
  RemindersAccountThrottlerGuard,
  RemindersThrottlerModule,
} from './reminders-throttler.module.js';
import { RemindersService } from './reminders.service.js';
import { RemindersRepository } from './reminders.repository.js';
import { NotificationLogsModule } from './notification-logs.module.js';
import { RemindersScheduler } from './reminders.scheduler.js';
import { RemindersDateSync } from './reminders.date-sync.js';
import { RemindersPreferenceOff } from './reminders.preference-off.js';
import { ScheduledRemindersController } from './scheduled-reminders.controller.js';
import { ReminderEntity, ReminderSchema } from './schemas/reminder.schema.js';
import { AuctionsModule } from '../auctions/auctions.module.js';
import { UsersModule } from '../users/users.module.js';
import { EmailModule } from '../email/email.module.js';
import { CommonModule } from '../common/common.module.js';
import businessConfig from '../config/business.config.js';
import schedulerConfig from '../config/scheduler.config.js';
import { RemindersPersonalData } from './reminders.personal-data.js';
import { PersonalDataRegistryModule } from '../privacy/registry/personal-data-registry.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: ReminderEntity.name, schema: ReminderSchema }]),
    NotificationLogsModule, // SPEC-008 BR-008-33: the delivery log, with its export and purge
    ConfigModule.forFeature(schedulerConfig),
    ConfigModule.forFeature(businessConfig), // AR-43: REMINDERS_MAX_PER_USER
    AuctionsModule,
    UsersModule,
    EmailModule,
    CommonModule,
    // SPEC-008: the preference a reminder is checked against. The dependency goes one way only:
    // notifications never imports reminders (AR-09).
    NotificationsModule,
    RemindersThrottlerModule, // SC-04: a per-account limit on the reminder write routes
    PersonalDataRegistryModule, // SPEC-010: registered for export and purge
  ],
  controllers: [RemindersController, ScheduledRemindersController],
  providers: [
    RemindersAccountThrottlerGuard,
    RemindersService,
    RemindersScheduler,
    RemindersDateSync,
    RemindersRepository,
    RemindersPersonalData,
    RemindersPreferenceOff, // SPEC-008: turning reminder e-mails off cancels what is scheduled
  ],
  exports: [RemindersService],
})
export class RemindersModule {}
