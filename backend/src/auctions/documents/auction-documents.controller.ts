import { Controller, Get, Header, Param, UseGuards } from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { ApiJwtAuth } from '../../auth/decorators/api-jwt-auth.decorator.js';
import { ApiErrorResponses } from '../../common/errors/api-error-responses.decorator.js';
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
 * linked per request, 60 seconds, to ANY signed-in account (any plan, any persona); a visitor gets
 * 401 (SC-07: the route is not @Public, the global JwtAuthGuard denies by default). The document
 * names people, so the link is never public, never cached and never logged: only a counter is.
 * Limited per account (SC-04), see auction-documents-throttler.module.ts.
 */
@ApiTags('auctions')
@ApiErrorResponses()
@Controller('auctions')
export class AuctionDocumentsController {
  constructor(private readonly documents: AuctionDocumentsService) {}

  @Get(':code/matricula-link')
  @UseGuards(MatriculaLinkThrottlerGuard) // SC-04, per account
  @Header('Cache-Control', 'no-store') // SC-25: a signed link to personal data is never cached
  @ApiJwtAuth() // 401 without a session
  @ApiOperation({
    summary:
      'A 60-second download link for the platform’s copy of a property’s matrícula (any signed-in account, BR-005-28)',
  })
  @ApiOkResponse({ type: MatriculaLinkResponseDto })
  @ApiNotFoundResponse({ description: 'AUCTION_NOT_FOUND', type: ErrorResponseDto })
  @ApiTooManyRequestsResponse({
    description: 'TOO_MANY_REQUESTS: the account’s limit per window (SC-04)',
    type: ErrorResponseDto,
  })
  async matriculaLink(@Param('code') code: string): Promise<MatriculaLinkResponseDto> {
    return this.documents.issueMatriculaLink(code);
  }
}
