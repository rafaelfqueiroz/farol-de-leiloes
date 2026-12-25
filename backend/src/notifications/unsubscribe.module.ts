// SPEC-008 BR-008-12: the public unsubscribe routes and their limits. A module of its own, so these
// limits are not mixed with the signed-in ones of the notification preferences.
import { Module } from '@nestjs/common';
import { NotificationsModule } from './notifications.module.js';
import {
  UnsubscribeThrottlerGuard,
  UnsubscribeThrottlerModule,
} from './unsubscribe-throttler.module.js';
import { UnsubscribeController } from './unsubscribe.controller.js';

@Module({
  imports: [NotificationsModule, UnsubscribeThrottlerModule],
  controllers: [UnsubscribeController],
  providers: [UnsubscribeThrottlerGuard],
})
export class UnsubscribeModule {}
