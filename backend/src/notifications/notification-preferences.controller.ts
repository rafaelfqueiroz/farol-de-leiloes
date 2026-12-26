import { Body, Controller, Get, HttpCode, HttpStatus, Put, UseGuards } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { AccessContext } from '../access/access-context.js';
import { Access } from '../access/decorators/access.decorator.js';
import { SessionCredentialVersion } from '../access/decorators/session-credential-version.decorator.js';
import { ApiJwtAuth } from '../auth/decorators/api-jwt-auth.decorator.js';
import { ApiErrorResponses } from '../common/errors/api-error-responses.decorator.js';
import { ErrorResponseDto } from '../common/errors/error-response.dto.js';
import {
  NotificationPreferencesResponseDto,
  NotificationPreferencesUpdateResponseDto,
  UpdateNotificationPreferencesDto,
} from './dto/notification-preferences.dto.js';
import { NotificationPreferencesService } from './notification-preferences.service.js';
import { NotificationsAccountThrottlerGuard } from './notifications-throttler.module.js';

@ApiTags('notifications')
@ApiErrorResponses()
@ApiJwtAuth()
@Controller('notifications/preferences')
export class NotificationPreferencesController {
  constructor(private readonly preferences: NotificationPreferencesService) {}

  @Get()
  @ApiOperation({
    summary: 'The notification preferences of the signed-in account',
    description:
      'BR-008-05: the event types that can reach the account given its current personas, each with its channels and the default (on, by e-mail) applied (BR-008-04). Account notifications are `locked` (BR-008-07).',
  })
  @ApiOkResponse({ type: NotificationPreferencesResponseDto })
  async list(@Access() access: AccessContext): Promise<NotificationPreferencesResponseDto> {
    return new NotificationPreferencesResponseDto(await this.preferences.list(access));
  }

  @Put()
  @HttpCode(HttpStatus.OK)
  @UseGuards(NotificationsAccountThrottlerGuard) // SC-04: per account
  @ApiTooManyRequestsResponse({ description: 'TOO_MANY_REQUESTS', type: ErrorResponseDto })
  @ApiOperation({
    summary: 'Change notification preferences, all or none',
    description:
      'BR-008-02: `{ preferences: [{ eventType, channel, enabled }] }`, at most 50. Idempotent. The whole list is refused when one entry is, and the writes commit in one transaction (all or none). Turning PROPERTY_DATE_REMINDER off also cancels the account’s scheduled reminders in that transaction (BR-008-06) and answers how many.',
  })
  @ApiOkResponse({ type: NotificationPreferencesUpdateResponseDto })
  @ApiUnprocessableEntityResponse({
    description:
      'NOTIFICATION_EVENT_UNKNOWN, NOTIFICATION_EVENT_NOT_OFFERED (BR-008-05), NOTIFICATION_EVENT_LOCKED (BR-008-07), NOTIFICATION_CHANNEL_UNAVAILABLE (WHATSAPP until SPEC-025, BR-008-03)',
    type: ErrorResponseDto,
  })
  async update(
    @Access() access: AccessContext,
    @SessionCredentialVersion() credentialVersion: number,
    @Body() dto: UpdateNotificationPreferencesDto,
  ): Promise<NotificationPreferencesUpdateResponseDto> {
    return new NotificationPreferencesUpdateResponseDto(
      await this.preferences.update(access, dto.preferences, credentialVersion),
    );
  }
}
