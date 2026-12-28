import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AccessContext } from '../access/access-context.js';
import { Access } from '../access/decorators/access.decorator.js';
import { ApiConfirmedEmail } from '../auth/contracts/api-confirmed-email.decorator.js';
import { ApiJwtAuth } from '../auth/contracts/api-jwt-auth.decorator.js';
import { ConfirmedEmailGuard } from '../auth/contracts/confirmed-email.guard.js';
import { ApiErrorResponses } from '../common/errors/api-error-responses.decorator.js';
import { ErrorResponseDto } from '../common/errors/error-response.dto.js';
import { ApiPaginatedResponse } from '../common/pagination/api-paginated-response.decorator.js';
import { mapPage, type Paginated } from '../common/pagination/paginated.js';
import { PaginationQueryDto } from '../common/pagination/pagination-query.dto.js';
import { AllowWithoutTerms } from '../privacy/contracts/allow-without-terms.decorator.js';
import { OfficeMemberResponseDto, OfficeResponseDto } from './dto/office-response.dto.js';
import { RenameOfficeDto } from './dto/rename-office.dto.js';
import { RequestOwnershipDto } from './dto/request-ownership.dto.js';
import { OfficeOwnershipService } from './office-ownership.service.js';
import {
  OFFICE_OWNER_REQUEST_RATE_LIMIT,
  OFFICE_RENAME_RATE_LIMIT,
  OfficeMembersThrottlerGuard,
  OfficeOwnerRequestThrottlerGuard,
  OfficeRenameThrottlerGuard,
} from './offices-throttler.module.js';
import { OfficesService } from './offices.service.js';

const OWNER_STAYS =
  'OFFICE_HANDOVER_REQUIRED: the owner passes the ownership first, because somebody else is in the ' +
  'office (a deactivated account counts). OFFICE_LAST_MEMBER: the owner is alone in it';

const MEMBERS_LIMIT =
  'TOO_MANY_REQUESTS: more than 30 a minute for one account, counted together with removing a ' +
  'member, leaving, and answering, cancelling or dismissing a request about the ownership (SC-04)';

const OWNER_ONLY =
  'EMAIL_VERIFICATION_REQUIRED (BR-001-04), FORBIDDEN or OFFICE_OWNER_REQUIRED (another member)';

const TERMS_WAIT = 'TERMS_ACCEPTANCE_REQUIRED while a new version of the terms waits (BR-010-05)';

const COLLEAGUE_ONLY =
  'EMAIL_VERIFICATION_REQUIRED (BR-001-04), or FORBIDDEN: the caller is in no office, or, ' +
  `to accept, their account may not own one by now. ${TERMS_WAIT}`;

const NO_OPEN_REQUEST =
  'OFFICE_HANDOVER_REQUEST_NOT_FOUND: there is no open request. One answer for a request that ' +
  'ran out, was cancelled, replaced or declined, or was made to somebody else';

/**
 * SPEC-011: the caller's own office. It is the one of their current membership, read on this request;
 * no route takes an office id (AR-13, BR-002-11). An account with no office is FORBIDDEN, as on every
 * office route. A read-only office answers too, and only refuses the rename (BR-011-38).
 *
 * The two reads, the removal, and asking a colleague to take the office over or cancelling that, work
 * while a new version of the terms waits for an answer (`@AllowWithoutTerms()`, BR-010-05): an owner
 * has to pass the ownership or remove the others before the account can be deleted (BR-011-40).
 */
@ApiTags('office')
@ApiErrorResponses()
@ApiJwtAuth()
@ApiConfirmedEmail()
@UseGuards(ConfirmedEmailGuard) // BR-001-04
@Controller('office')
export class OfficesController {
  constructor(
    private readonly offices: OfficesService,
    private readonly ownership: OfficeOwnershipService,
  ) {}

  @Get()
  @AllowWithoutTerms()
  @ApiOperation({
    summary: 'The office of the caller, and their role in it',
    description:
      'For any member. It also says whether the plan of the office has ended, and from when the ' +
      'office is read-only (BR-012-28), and nothing else of the plan. FORBIDDEN (403) for an account ' +
      'that is in no office.',
  })
  @ApiOkResponse({ type: OfficeResponseDto })
  async get(@Access() access: AccessContext): Promise<OfficeResponseDto> {
    return new OfficeResponseDto(await this.offices.view(access));
  }

  @Patch()
  @UseGuards(OfficeRenameThrottlerGuard) // SC-04: per account, apart from the changes of members
  @Throttle({ default: OFFICE_RENAME_RATE_LIMIT })
  @ApiOperation({
    summary: 'Rename the office',
    description:
      'BR-011-03. For the owner only: OFFICE_OWNER_REQUIRED (403) for another member. ' +
      'OFFICE_READ_ONLY (403) while the office is read-only. The name it already has changes nothing.',
  })
  @ApiOkResponse({ type: OfficeResponseDto })
  @ApiForbiddenResponse({
    description:
      'EMAIL_VERIFICATION_REQUIRED (BR-001-04), FORBIDDEN, OFFICE_OWNER_REQUIRED or OFFICE_READ_ONLY',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'TOO_MANY_REQUESTS: more than 10 renames an hour for one account (SC-04)',
    type: ErrorResponseDto,
  })
  async rename(
    @Access() access: AccessContext,
    @Body() body: RenameOfficeDto,
  ): Promise<OfficeResponseDto> {
    return new OfficeResponseDto(await this.offices.rename(access, body.name));
  }

  @Post('owner-request')
  @UseGuards(OfficeOwnerRequestThrottlerGuard) // SC-04: per account, in a counter of its own
  @Throttle({ default: OFFICE_OWNER_REQUEST_RATE_LIMIT })
  @AllowWithoutTerms()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Ask a colleague to take the office over',
    description:
      'BR-011-39. For the owner only, also while the office is read-only. The colleague gets an ' +
      'e-mail and has 7 days to accept; nothing changes until then. One request at a time. Answers ' +
      'the office with the request: `ownerRequest.emailSent` false says that the e-mail surely ' +
      'did not go out, and then the same colleague can be asked again at once.',
  })
  @ApiOkResponse({ type: OfficeResponseDto })
  @ApiBadRequestResponse({
    description: 'VALIDATION_FAILED: no `memberId`, or it is the caller’s own',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({ description: OWNER_ONLY, type: ErrorResponseDto })
  @ApiNotFoundResponse({
    description:
      'OFFICE_MEMBER_NOT_FOUND: no such current member (also for another office’s id, AR-14)',
    type: ErrorResponseDto,
  })
  @ApiConflictResponse({
    description:
      'OFFICE_HANDOVER_TARGET_INACTIVE: the account of the colleague is deactivated. ' +
      'OFFICE_HANDOVER_REQUEST_OPEN: there is an open request, to be cancelled first',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description:
      'OFFICE_HANDOVER_EMAIL_LIMITED: such an e-mail to this colleague was tried in the last 24 ' +
      'hours, and was accepted by the mail server or may have been; the context has `availableAt`, the instant from which it works. TOO_MANY_REQUESTS: more than 10 ' +
      'an hour for one account (SC-04)',
    type: ErrorResponseDto,
  })
  async requestOwnership(
    @Access() access: AccessContext,
    @Body() body: RequestOwnershipDto,
  ): Promise<OfficeResponseDto> {
    await this.ownership.request(access, body.memberId);
    return new OfficeResponseDto(await this.offices.view(access));
  }

  @Delete('owner-request')
  @UseGuards(OfficeMembersThrottlerGuard) // SC-04: per account, one counter with leaving
  @AllowWithoutTerms()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Cancel the open request to take the office over',
    description:
      'BR-011-39. For the owner only. The e-mail already sent still counts for its 24 hours.',
  })
  @ApiNoContentResponse({ description: 'Cancelled: it can no longer be accepted' })
  @ApiForbiddenResponse({ description: OWNER_ONLY, type: ErrorResponseDto })
  @ApiNotFoundResponse({ description: NO_OPEN_REQUEST, type: ErrorResponseDto })
  @ApiTooManyRequestsResponse({ description: MEMBERS_LIMIT, type: ErrorResponseDto })
  async cancelOwnerRequest(@Access() access: AccessContext): Promise<void> {
    await this.ownership.cancel(access);
  }

  @Post('owner-request/dismiss')
  @UseGuards(OfficeMembersThrottlerGuard) // SC-04: per account, one counter with leaving
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Dismiss the notice of how the last request ended',
    description:
      'For the owner only: the request that was declined or ran out is no longer shown. An open one ' +
      'is left as it is, and repeating the call changes nothing.',
  })
  @ApiNoContentResponse({ description: 'No ended request is shown any more' })
  @ApiForbiddenResponse({
    description: `${OWNER_ONLY}. ${TERMS_WAIT}`,
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({ description: MEMBERS_LIMIT, type: ErrorResponseDto })
  async dismissOwnerRequest(@Access() access: AccessContext): Promise<void> {
    await this.ownership.dismiss(access);
  }

  @Post('owner-request/accept')
  @UseGuards(OfficeMembersThrottlerGuard) // SC-04: per account, one counter with leaving
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Accept to take the office over',
    description:
      'BR-011-39. For the colleague it was asked of, also while the office is read-only. From the ' +
      'next request on they are the owner, and the former owner is a member like the others.',
  })
  @ApiNoContentResponse({ description: 'The caller is the owner of the office' })
  @ApiForbiddenResponse({ description: COLLEAGUE_ONLY, type: ErrorResponseDto })
  @ApiNotFoundResponse({ description: NO_OPEN_REQUEST, type: ErrorResponseDto })
  @ApiTooManyRequestsResponse({ description: MEMBERS_LIMIT, type: ErrorResponseDto })
  async acceptOwnership(@Access() access: AccessContext): Promise<void> {
    await this.ownership.accept(access);
  }

  @Post('owner-request/decline')
  @UseGuards(OfficeMembersThrottlerGuard) // SC-04: per account, one counter with leaving
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Decline to take the office over',
    description:
      'BR-011-39. For the colleague it was asked of. Nothing changes; the owner sees it on the ' +
      'office’s page.',
  })
  @ApiNoContentResponse({ description: 'Declined' })
  @ApiForbiddenResponse({ description: COLLEAGUE_ONLY, type: ErrorResponseDto })
  @ApiNotFoundResponse({ description: NO_OPEN_REQUEST, type: ErrorResponseDto })
  @ApiTooManyRequestsResponse({ description: MEMBERS_LIMIT, type: ErrorResponseDto })
  async declineOwnership(@Access() access: AccessContext): Promise<void> {
    await this.ownership.decline(access);
  }

  @Post('leave')
  @UseGuards(OfficeMembersThrottlerGuard) // SC-04: per account, one counter with the removal
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Leave the office',
    description:
      'BR-011-11. For a member who is not the owner, also while the office is read-only. The ' +
      'account, its session and what it keeps outside the office stay (BR-011-13).',
  })
  @ApiNoContentResponse({ description: 'Left: the next request for the office is refused' })
  @ApiConflictResponse({ description: OWNER_STAYS, type: ErrorResponseDto })
  @ApiTooManyRequestsResponse({ description: MEMBERS_LIMIT, type: ErrorResponseDto })
  async leave(@Access() access: AccessContext): Promise<void> {
    await this.offices.leave(access);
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

  @Delete('members/:id')
  @UseGuards(OfficeMembersThrottlerGuard) // SC-04: per account, one counter with leaving
  @AllowWithoutTerms()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Remove a member from the office',
    description:
      'BR-011-11. For the owner only, also while the office is read-only: OFFICE_OWNER_REQUIRED ' +
      '(403) for another member. The id is the membership id of the list. The person keeps the ' +
      'account, its session and what it keeps outside the office (BR-011-13), and can join again.',
  })
  @ApiNoContentResponse({ description: 'Removed: their next request for the office is refused' })
  @ApiForbiddenResponse({
    description: 'EMAIL_VERIFICATION_REQUIRED (BR-001-04), FORBIDDEN or OFFICE_OWNER_REQUIRED',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description:
      'OFFICE_MEMBER_NOT_FOUND: no such current member (also for another office’s id, AR-14)',
    type: ErrorResponseDto,
  })
  @ApiConflictResponse({
    description: `The id is the caller’s own. ${OWNER_STAYS}`,
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({ description: MEMBERS_LIMIT, type: ErrorResponseDto })
  async removeMember(@Access() access: AccessContext, @Param('id') id: string): Promise<void> {
    await this.offices.removeMember(access, id);
  }
}
