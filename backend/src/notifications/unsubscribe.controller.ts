// SPEC-008 BR-008-12, BR-008-37 (#8): the routes of an unsubscribe link. PUBLIC (SC-07): no cookie and no
// session; the token in the body is the authority, and only the holder of an e-mail has it. All are
// POSTs, so the token is never in a URL the API logs, and nothing changes on a GET.
import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import {
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { Public } from '../auth/decorators/public.decorator.js';
import { ApiErrorResponses } from '../common/errors/api-error-responses.decorator.js';
import { ErrorResponseDto } from '../common/errors/error-response.dto.js';
import {
  UnsubscribeConfirmedDto,
  UnsubscribeStateDto,
  UnsubscribeStatusDto,
  UnsubscribeTokenDto,
} from './dto/unsubscribe.dto.js';
import { UnsubscribeThrottlerGuard } from './unsubscribe-throttler.module.js';
import { UnsubscribeService } from './unsubscribe.service.js';

@ApiTags('unsubscribe')
@ApiErrorResponses()
@ApiNotFoundResponse({
  description:
    'UNSUBSCRIBE_LINK_INVALID: one answer for every link that is not good, and for an account that is gone (SC-05)',
  type: ErrorResponseDto,
})
@ApiTooManyRequestsResponse({ description: 'TOO_MANY_REQUESTS', type: ErrorResponseDto })
@Public()
@UseGuards(UnsubscribeThrottlerGuard) // SC-04: per address and per link
@Controller('unsubscribe')
export class UnsubscribeController {
  constructor(private readonly unsubscribe: UnsubscribeService) {}

  @Post('one-click')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Unsubscribe in one click (public)',
    description:
      'RFC 8058: the web app receives the mail program’s POST at /api/unsubscribe/{token} and passes the token on. Turns off only the kind of e-mail of the link; idempotent, with the same answer whether or not something changed. Scheduled reminders are cancelled at their send time, not now (BR-008-38).',
  })
  @ApiNoContentResponse({ description: 'Done, or already off' })
  oneClick(@Body() dto: UnsubscribeTokenDto): Promise<void> {
    return this.unsubscribe.oneClick(dto.token);
  }

  @Post('status')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'What an unsubscribe link would turn off (public, changes nothing)',
    description:
      'Only the kind, whether it is already off and whether this link can still undo that: no name, address or count (BR-008-37).',
  })
  @ApiOkResponse({ type: UnsubscribeStatusDto })
  async status(@Body() dto: UnsubscribeTokenDto): Promise<UnsubscribeStatusDto> {
    return new UnsubscribeStatusDto(await this.unsubscribe.status(dto.token));
  }

  @Post('confirm')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'The unsubscribe page’s button (public)',
    description: 'As one-click, and says whether this link’s undo can give it back.',
  })
  @ApiOkResponse({ type: UnsubscribeConfirmedDto })
  async confirm(@Body() dto: UnsubscribeTokenDto): Promise<UnsubscribeConfirmedDto> {
    return new UnsubscribeConfirmedDto(await this.unsubscribe.confirm(dto.token));
  }

  @Post('undo')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Give back what this link turned off (public)',
    description:
      'BR-008-37: only the events whose latest entry is this link turning them off, for 24 hours after it did; a later off stands. Turning off has no time limit.',
  })
  @ApiOkResponse({ type: UnsubscribeStateDto })
  async undo(@Body() dto: UnsubscribeTokenDto): Promise<UnsubscribeStateDto> {
    return new UnsubscribeStateDto(await this.unsubscribe.undo(dto.token));
  }
}
