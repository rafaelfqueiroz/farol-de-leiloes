import { Controller, Get, Header, Param, UseGuards } from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { ApiConfirmedEmail } from '../../auth/contracts/api-confirmed-email.decorator.js';
import { ApiJwtAuth } from '../../auth/contracts/api-jwt-auth.decorator.js';
import { ApiErrorResponses } from '../../common/errors/api-error-responses.decorator.js';
import { ConfirmedEmailGuard } from '../../auth/contracts/confirmed-email.guard.js';
import { ErrorResponseDto } from '../../common/errors/error-response.dto.js';
import { AuctionDocumentsService } from './auction-documents.service.js';
import { MatriculaLinkThrottlerGuard } from './auction-documents-throttler.module.js';

export class MatriculaLinkResponseDto {
  @ApiProperty({ type: String, description: 'A download link, valid for expiresInSeconds' })
  url!: string;

  @ApiProperty({ type: 'integer', example: 60 })
  expiresInSeconds!: number;
}

/**
 * SPEC-004 BR-004-22, SPEC-005 BR-005-28 (PRD D-65, DL-005-08), SC-18, SC-25: the matrícula copy is
 * linked per request, 60 seconds, to ANY signed-in account with a confirmed e-mail (any plan, any
 * persona; BR-001-04); a visitor gets 401 (SC-07: the route is not @Public, the global JwtAuthGuard
 * denies by default). The document names people, so the link is never public, never cached and
 * never logged: only a counter is. An unconfirmed account gets 403 before the limit counts it.
 * Limited per account and per client address (SC-04, BR-005-28), see
 * auction-documents-throttler.module.ts.
 */
@ApiTags('auctions')
@ApiErrorResponses()
@Controller('auctions')
export class AuctionDocumentsController {
  constructor(private readonly documents: AuctionDocumentsService) {}

  @Get(':code/matricula-link')
  // One list, in running order: the confirmed e-mail (BR-001-04) is checked before the limit (SC-04,
  // per account and per address), so a refusal for an unconfirmed e-mail uses none of the account's share.
  @UseGuards(ConfirmedEmailGuard, MatriculaLinkThrottlerGuard)
  @Header('Cache-Control', 'no-store') // SC-25: a signed link to personal data is never cached
  @ApiJwtAuth() // 401 without a session
  @ApiConfirmedEmail() // 403 EMAIL_VERIFICATION_REQUIRED
  @ApiOperation({
    summary:
      'A 60-second download link for the platform’s copy of a property’s matrícula (any signed-in account with a confirmed e-mail, BR-005-28)',
  })
  @ApiOkResponse({ type: MatriculaLinkResponseDto })
  @ApiNotFoundResponse({ description: 'AUCTION_NOT_FOUND', type: ErrorResponseDto })
  @ApiTooManyRequestsResponse({
    description: 'TOO_MANY_REQUESTS: the account’s or the address’s limit per window (SC-04)',
    type: ErrorResponseDto,
  })
  async matriculaLink(@Param('code') code: string): Promise<MatriculaLinkResponseDto> {
    return this.documents.issueMatriculaLink(code);
  }
}
