// SPEC-008 (#8, frames F4a and F4d): how many reminders turning the e-mails off would cancel. Its own
// controller, without the confirmed e-mail guard of the reminder routes (BR-001-04): the preference
// switch it serves is open to every signed-in account, and it answers only a number of the caller's
// own records.
import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AccessContext } from '../access/access-context.js';
import { Access } from '../access/decorators/access.decorator.js';
import { ApiJwtAuth } from '../auth/decorators/api-jwt-auth.decorator.js';
import { ApiErrorResponses } from '../common/errors/api-error-responses.decorator.js';
import { ScheduledRemindersCountDto } from './dto/scheduled-reminders-count.dto.js';
import { RemindersService } from './reminders.service.js';

@ApiTags('reminders')
@ApiErrorResponses()
@ApiJwtAuth()
@Controller('reminders/scheduled')
export class ScheduledRemindersController {
  constructor(private readonly reminders: RemindersService) {}

  @Get('count')
  @ApiOperation({
    summary: 'How many reminders of the signed-in account are waiting to be sent',
    description:
      'SCHEDULED only: a reminder already being sent is left to its delivery. It is what turning reminder e-mails off would cancel.',
  })
  @ApiOkResponse({ type: ScheduledRemindersCountDto })
  async count(@Access() access: AccessContext): Promise<ScheduledRemindersCountDto> {
    return new ScheduledRemindersCountDto(await this.reminders.countAwaitingSend(access));
  }
}
