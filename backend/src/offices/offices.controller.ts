import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AccessContext } from '../access/access-context.js';
import { Access } from '../access/decorators/access.decorator.js';
import { ApiConfirmedEmail } from '../auth/contracts/api-confirmed-email.decorator.js';
import { ApiJwtAuth } from '../auth/contracts/api-jwt-auth.decorator.js';
import { ConfirmedEmailGuard } from '../auth/contracts/confirmed-email.guard.js';
import { ApiErrorResponses } from '../common/errors/api-error-responses.decorator.js';
import { ApiPaginatedResponse } from '../common/pagination/api-paginated-response.decorator.js';
import { mapPage, type Paginated } from '../common/pagination/paginated.js';
import { PaginationQueryDto } from '../common/pagination/pagination-query.dto.js';
import { AllowWithoutTerms } from '../privacy/contracts/allow-without-terms.decorator.js';
import { OfficeMemberResponseDto, OfficeResponseDto } from './dto/office-response.dto.js';
import { OfficesService } from './offices.service.js';

/**
 * SPEC-011: the caller's own office. It is the one of their current membership, read on this request;
 * no route takes an office id (AR-13, BR-002-11). An account with no office is FORBIDDEN, as on every
 * office route. A read-only office answers too (BR-011-38).
 *
 * Both routes work while a new version of the terms waits for an answer (`@AllowWithoutTerms()`,
 * BR-010-05): an owner may have to look at the team before the account can be deleted.
 */
@ApiTags('office')
@ApiErrorResponses()
@ApiJwtAuth()
@ApiConfirmedEmail()
@UseGuards(ConfirmedEmailGuard) // BR-001-04
@Controller('office')
export class OfficesController {
  constructor(private readonly offices: OfficesService) {}

  @Get()
  @AllowWithoutTerms()
  @ApiOperation({
    summary: 'The office of the caller, and their role in it',
    description: 'For any member. FORBIDDEN (403) for an account that is in no office.',
  })
  @ApiOkResponse({ type: OfficeResponseDto })
  async get(@Access() access: AccessContext): Promise<OfficeResponseDto> {
    return new OfficeResponseDto(await this.offices.view(access));
  }

  @Get('members')
  @AllowWithoutTerms()
  @ApiOperation({
    summary: 'The current members of the office: the owner first, then by time in it',
    description:
      'BR-011-14. For any member; only the owner is told that the account of a colleague is ' +
      'deactivated. FORBIDDEN (403) for an account that is in no office.',
  })
  @ApiPaginatedResponse(OfficeMemberResponseDto)
  async members(
    @Access() access: AccessContext,
    @Query() query: PaginationQueryDto,
  ): Promise<Paginated<OfficeMemberResponseDto>> {
    const page = await this.offices.members(access, query);
    return mapPage(page, (member) => new OfficeMemberResponseDto(member));
  }
}
