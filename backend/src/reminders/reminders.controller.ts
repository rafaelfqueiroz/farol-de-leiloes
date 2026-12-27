import {
  Controller,
  UseGuards,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { RemindersAccountThrottlerGuard } from './reminders-throttler.module.js';
import { RemindersService } from './reminders.service.js';
import type { AccessContext } from '../access/access-context.js';
import { Access } from '../access/decorators/access.decorator.js';
import { CreateReminderDto } from './dto/create-reminder.dto.js';
import { UpdateReminderDto } from './dto/update-reminder.dto.js';
import { ReminderResponseDto } from './dto/reminder-response.dto.js';
import { ApiJwtAuth } from '../auth/contracts/api-jwt-auth.decorator.js';
import { ApiConfirmedEmail } from '../auth/contracts/api-confirmed-email.decorator.js';
import { ConfirmedEmailGuard } from '../auth/contracts/confirmed-email.guard.js';
import { ApiErrorResponses } from '../common/errors/api-error-responses.decorator.js';
import { ErrorResponseDto } from '../common/errors/error-response.dto.js';
import { ApiPaginatedResponse } from '../common/pagination/api-paginated-response.decorator.js';
import { PaginationQueryDto } from '../common/pagination/pagination-query.dto.js';
import { mapPage, type Paginated } from '../common/pagination/paginated.js';

const NOT_FOUND = { description: 'REMINDER_NOT_FOUND', type: ErrorResponseDto };
const READ_ONLY = {
  description:
    'REMINDER_ALREADY_SENT: sent, failed and cancelled reminders are read-only (BR-007-20)',
  type: ErrorResponseDto,
};

@ApiTags('reminders')
@ApiErrorResponses()
@ApiJwtAuth()
@ApiConfirmedEmail()
@UseGuards(ConfirmedEmailGuard) // BR-001-04: server-side, not only the frontend banner
@Controller('reminders')
export class RemindersController {
  constructor(private readonly remindersService: RemindersService) {}

  @Get()
  @ApiOperation({
    summary: 'The signed-in user reminders, by send time (paginated, AR-35)',
    description: 'BR-007-22: soonest send time first.',
  })
  @ApiPaginatedResponse(ReminderResponseDto)
  async findAll(
    @Access() access: AccessContext,
    @Query() query: PaginationQueryDto,
  ): Promise<Paginated<ReminderResponseDto>> {
    const page = await this.remindersService.findPageByUser(access, query);
    return mapPage(page, (reminder) => new ReminderResponseDto(reminder));
  }

  @Get(':id')
  @ApiOperation({ summary: 'One of the signed-in user reminders' })
  @ApiOkResponse({ type: ReminderResponseDto })
  @ApiNotFoundResponse(NOT_FOUND)
  async findOne(
    @Access() access: AccessContext,
    @Param('id') id: string,
  ): Promise<ReminderResponseDto> {
    const reminder = await this.remindersService.findOne(access, id);
    return new ReminderResponseDto(reminder);
  }

  @Post()
  @UseGuards(RemindersAccountThrottlerGuard) // SC-04: per account
  @ApiTooManyRequestsResponse({ description: 'TOO_MANY_REQUESTS', type: ErrorResponseDto })
  @ApiOperation({
    summary: 'Schedule a reminder for a date of an active property',
    description:
      'BR-007-13..16: `{ auctionCode, roundLabel, leadMinutes, description? }`. The previous shape `{ auctionId, channel, scheduledAt }` is refused with 400 since the AR-28 contract.',
  })
  @ApiCreatedResponse({ type: ReminderResponseDto })
  @ApiConflictResponse({
    description:
      'REMINDER_DUPLICATE (an identical reminder, scheduled or being sent), REMINDER_LIMIT_REACHED (the account already holds the most scheduled reminders it may, REMINDERS_MAX_PER_USER; `context.limit`), REMINDER_DAILY_LIMIT_REACHED (at most REMINDERS_MAX_CREATED_PER_DAY new reminders per account in 24 hours; `context.limit`), REMINDER_EMAILS_OFF (reminder e-mails are off in the notification preferences, SPEC-008 BR-008-06), AUCTION_NOT_ACTIVE, AUCTION_ALREADY_STARTED',
    type: ErrorResponseDto,
  })
  @ApiUnprocessableEntityResponse({
    description: 'REMINDER_ROUND_NOT_FOUND, REMINDER_DATE_IN_PAST',
    type: ErrorResponseDto,
  })
  async create(
    @Access() access: AccessContext,
    @Body() dto: CreateReminderDto,
  ): Promise<ReminderResponseDto> {
    const reminder = await this.remindersService.create(access, dto);
    return new ReminderResponseDto(reminder);
  }

  @Patch(':id')
  @UseGuards(RemindersAccountThrottlerGuard) // SC-04: per account
  @ApiTooManyRequestsResponse({ description: 'TOO_MANY_REQUESTS', type: ErrorResponseDto })
  @ApiOperation({
    summary: 'Change the lead time of a scheduled reminder',
    description:
      'BR-007-20: `{ leadMinutes?, description? }`. The legacy `scheduledAt` and `channel` are refused with 400 since the AR-28 contract.',
  })
  @ApiOkResponse({ type: ReminderResponseDto })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(READ_ONLY)
  async update(
    @Access() access: AccessContext,
    @Param('id') id: string,
    @Body() dto: UpdateReminderDto,
  ): Promise<ReminderResponseDto> {
    const reminder = await this.remindersService.update(access, id, dto);
    return new ReminderResponseDto(reminder);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a scheduled reminder' })
  @ApiNoContentResponse({ description: 'Deleted' })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(READ_ONLY)
  async delete(@Access() access: AccessContext, @Param('id') id: string): Promise<void> {
    await this.remindersService.delete(access, id);
  }
}
