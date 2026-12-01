import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { ApiJwtAuth } from '../auth/decorators/api-jwt-auth.decorator.js';
import { RequiresEntitlement } from '../access/decorators/access-guards.decorator.js';
import { ADVISOR_ENTITLEMENT } from '../subscriptions/domain/office-plan-state.js';
import { ErrorResponseDto } from '../common/errors/error-response.dto.js';
import { AiSearchThrottlerGuard } from './ai-throttler.module.js';
import { NlpService } from './services/nlp.service.js';
import { ChatRequestDto, ChatResponseDto } from './dto/chat.dto.js';
import { ApiErrorResponses } from '../common/errors/api-error-responses.decorator.js';

@ApiTags('ai')
@ApiJwtAuth()
@ApiErrorResponses()
@Controller('ai')
export class AiController {
  constructor(private readonly nlpService: NlpService) {}

  // #220, PRD D-64, SPEC-006 BR-006-01 / BR-006-11: a paid model call, so only a member of an office
  // whose advisor plan is in effect or in its grace period (SPEC-012, SPEC-002 BR-002-13/30). `write`
  // is what makes a read-only office not count (403 OFFICE_READ_ONLY). The entitlement guard comes
  // first, so a refused request is never counted against the account (SC-04). Decorators apply
  // bottom-up: the entitlement guard is listed first, so it runs before the throttler.
  @UseGuards(AiSearchThrottlerGuard)
  @RequiresEntitlement(ADVISOR_ENTITLEMENT, { write: true })
  @Post('extract-params')
  @ApiOperation({
    summary: 'Turn a search written in words into auction search parameters',
    description:
      'Natural-language search is for members of an office whose advisor plan is in effect or in its grace period (D-64). ' +
      'Limited per account (AI_SEARCH_RATE_LIMIT per AI_SEARCH_RATE_WINDOW_MINUTES, BR-006-11).',
  })
  @ApiTooManyRequestsResponse({
    description: 'TOO_MANY_REQUESTS: the account used up its natural-language searches',
    type: ErrorResponseDto,
  })
  @ApiCreatedResponse({ type: ChatResponseDto })
  async extractParams(@Body() dto: ChatRequestDto): Promise<ChatResponseDto> {
    return new ChatResponseDto(await this.nlpService.extractQueryParams(dto.message));
  }
}
