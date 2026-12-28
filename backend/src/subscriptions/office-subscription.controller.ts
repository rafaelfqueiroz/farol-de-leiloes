import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadGatewayResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { ApiPaginatedResponse } from '../common/pagination/api-paginated-response.decorator.js';
import { mapPage } from '../common/pagination/paginated.js';
import type { AccessContext } from '../access/access-context.js';
import { Access } from '../access/decorators/access.decorator.js';
import { ApiJwtAuth } from '../auth/contracts/api-jwt-auth.decorator.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { ConfirmedEmailGuard } from '../auth/contracts/confirmed-email.guard.js';
import type { AuthenticatedUser } from '../auth/interfaces/auth.interface.js';
import { AccountThrottlerGuard } from './billing-throttler.module.js';
import { ApiErrorResponses } from '../common/errors/api-error-responses.decorator.js';
import { ErrorResponseDto } from '../common/errors/error-response.dto.js';
import {
  ChangePlanRequestDto,
  CheckoutRequestDto,
  InvoicesQueryDto,
  OfficeSelectorDto,
} from './dto/office-subscription-request.dto.js';
import {
  InvoiceResponseDto,
  OfficeSubscriptionResponseDto,
  PlanChangePreviewResponseDto,
  RedirectUrlResponseDto,
} from './dto/office-subscription-response.dto.js';
import { SubscriptionsBillingService } from './subscriptions-billing.service.js';

const refusal = (description: string) => ({ description, type: ErrorResponseDto });

const NOT_YOURS = 'NOT_FOUND: `officeId` is no office of the caller, or does not exist (AR-14)';
const NO_PLAN = 'SUBSCRIPTION_NOT_FOUND: the office has never had a paid plan';
const BAD_REQUEST = 'VALIDATION_FAILED ({ fields })';
const PLAN_NOT_OFFERED = 'INVALID_PLAN: not a plan that can be chosen now';
const RELEASE_PENDING =
  'PAYER_RELEASE_PENDING: the office passed to this owner and the former one’s payment method is ' +
  'still being removed; nothing was charged, ask again in some minutes (BR-012-31)';
const METHOD_REQUIRED =
  'PAYMENT_METHOD_REQUIRED: nobody pays the plan since the office passed; the owner adds a payment ' +
  'method first (billing-portal). Nothing was charged or changed (BR-012-31)';
const BUSY =
  'WEBHOOK_BUSY: the payment provider was asked, but our record is being updated at this moment; ' +
  'read the plan again';

/**
 * SPEC-012 BR-012-11: the office's plan, for its owner. Another member is refused on every route here
 * with OFFICE_OWNER_REQUIRED, whatever the state of the plan. The office is the one AccessContext
 * chooses among the caller's own memberships, never a path id (AR-13, BR-002-11); a non-member gets
 * the same 404 as a missing office (AR-14). No route asks for a writable office: the owner of a
 * read-only or lapsed office manages its plan (BR-012-28).
 *
 * BR-012-14 still holds: nothing here sets a status, a plan or a limit. Each action asks the
 * payment provider, and the stored state follows what the provider reports (BR-012-13).
 */
@ApiTags('office-subscription')
@ApiErrorResponses()
@ApiJwtAuth()
@ApiForbiddenResponse(
  refusal(
    'OFFICE_OWNER_REQUIRED: the caller is a member of the office and not its owner (BR-012-11). ' +
      'FORBIDDEN: the caller is in no office, or, to start a first checkout, is an admin. ' +
      'EMAIL_VERIFICATION_REQUIRED (BR-001-04). TERMS_ACCEPTANCE_REQUIRED while a new version of the ' +
      'terms waits (BR-010-05)',
  ),
)
@ApiNotFoundResponse(refusal(NOT_YOURS))
@ApiTooManyRequestsResponse(
  refusal(
    'TOO_MANY_REQUESTS: more than 60 a minute for one account, on the billing routes (SC-04)',
  ),
)
@UseGuards(ConfirmedEmailGuard, AccountThrottlerGuard) // BR-001-04, SC-04: per account
@Controller('office/subscription')
export class OfficeSubscriptionController {
  constructor(private readonly billing: SubscriptionsBillingService) {}

  @Get()
  @ApiOperation({
    summary: 'The office plan: status, limit, journeys in progress and dates',
    description: 'BR-012-11. For the owner of the office only, like every route here.',
  })
  @ApiOkResponse({ type: OfficeSubscriptionResponseDto })
  @ApiNotFoundResponse(refusal(`${NOT_YOURS}. ${NO_PLAN}`))
  async get(
    @Access() access: AccessContext,
    @Query() query: OfficeSelectorDto,
  ): Promise<OfficeSubscriptionResponseDto> {
    return new OfficeSubscriptionResponseDto(await this.billing.view(access, query.officeId));
  }

  @Get('invoices')
  @ApiOperation({
    summary: 'The billing history, newest first, paginated (six a page by default)',
    description:
      'BR-012-11. Cut from the newest 100 invoices of the provider, so `total` is at most 100.',
  })
  @ApiPaginatedResponse(InvoiceResponseDto)
  @ApiBadGatewayResponse(
    refusal('BILLING_HISTORY_UNAVAILABLE: the payment provider cannot be read'),
  )
  async invoices(@Access() access: AccessContext, @Query() query: InvoicesQueryDto) {
    const page = await this.billing.invoices(access, query.officeId, {
      page: query.page,
      pageSize: query.pageSize,
    });
    return mapPage(page, (invoice) => new InvoiceResponseDto(invoice));
  }

  @Post('checkout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Start the hosted checkout of a plan',
    description:
      'For the owner of an office with no plan in effect, or for an account with no office (its first ' +
      'plan). Grants nothing: the plan takes effect when the payment provider confirms payment ' +
      '(BR-012-09).',
  })
  @ApiOkResponse({ type: RedirectUrlResponseDto })
  @ApiBadRequestResponse(
    refusal(`${BAD_REQUEST}. ${PLAN_NOT_OFFERED}. COUPON_INVALID: the coupon cannot be used`),
  )
  @ApiConflictResponse(
    refusal(
      'SUBSCRIPTION_ALREADY_ACTIVE: a plan is in effect. CHECKOUT_IN_PROGRESS: a payment is under way. ' +
        RELEASE_PENDING,
    ),
  )
  @ApiBadGatewayResponse(
    refusal(
      'CHECKOUT_SESSION_FAILED: the payment provider could not start it; nothing was charged',
    ),
  )
  @ApiServiceUnavailableResponse(
    refusal('OFFICE_CREATION_UNAVAILABLE: no office can be created yet (BR-012-07)'),
  )
  async checkout(
    @Access() access: AccessContext,
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: CheckoutRequestDto,
  ): Promise<RedirectUrlResponseDto> {
    const { url } = await this.billing.checkout(
      access,
      { email: user.email, name: user.name },
      body,
    );
    return new RedirectUrlResponseDto(url);
  }

  @Post('change')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Change the plan: an upgrade applies once paid, a downgrade at the next period',
    description:
      'A higher limit is an upgrade (BR-012-16); an equal or lower one is scheduled for the next ' +
      'billing period (BR-012-17).',
  })
  @ApiOkResponse({ type: OfficeSubscriptionResponseDto })
  @ApiBadRequestResponse(refusal(`${BAD_REQUEST}. ${PLAN_NOT_OFFERED}`))
  @ApiConflictResponse(
    refusal(
      'SUBSCRIPTION_NOT_CHANGEABLE: nothing is in effect, or the plan stops at the period end. ' +
        'QUOTE_STALE: an upgrade needs a quote that is still true; nothing was charged. ' +
        `${RELEASE_PENDING}. ${METHOD_REQUIRED}`,
    ),
  )
  @ApiBadGatewayResponse(refusal('CHANGE_PLAN_FAILED: the payment provider refused the change'))
  @ApiServiceUnavailableResponse(refusal(BUSY))
  async change(
    @Access() access: AccessContext,
    @Body() body: ChangePlanRequestDto,
  ): Promise<OfficeSubscriptionResponseDto> {
    return new OfficeSubscriptionResponseDto(
      await this.billing.changePlan(access, {
        planCode: body.planCode,
        ...(body.officeId === undefined ? {} : { officeId: body.officeId }),
        ...(body.quote === undefined
          ? {}
          : {
              quote: {
                planCode: body.quote.planCode,
                prorationDate: body.quote.prorationDate,
                amountDue: body.quote.amountDue,
                nextChargeAt: body.quote.nextChargeDate ?? null,
              },
            }),
      }),
    );
  }

  @Post('change-preview')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'What choosing a plan would do and charge now (read only)',
    description:
      'An upgrade answers the provider own prorated amount; a downgrade is scheduled for the next ' +
      'period and charges nothing now (BR-012-16, BR-012-17). Changes nothing.',
  })
  @ApiOkResponse({ type: PlanChangePreviewResponseDto })
  @ApiBadRequestResponse(refusal(`${BAD_REQUEST}. ${PLAN_NOT_OFFERED}`))
  @ApiConflictResponse(
    refusal(
      'SUBSCRIPTION_NOT_CHANGEABLE: nothing is in effect, or the plan stops at the period end',
    ),
  )
  @ApiBadGatewayResponse(
    refusal('CHANGE_PREVIEW_FAILED: the payment provider could not compute the amount'),
  )
  async changePreview(
    @Access() access: AccessContext,
    @Body() body: ChangePlanRequestDto,
  ): Promise<PlanChangePreviewResponseDto> {
    return new PlanChangePreviewResponseDto(await this.billing.previewChange(access, body));
  }

  @Post('cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Cancel: at the end of the paid period, or with a full refund inside the first 7 days',
    description: 'BR-012-19, BR-012-29. Cancelling what is already cancelling succeeds.',
  })
  @ApiOkResponse({ type: OfficeSubscriptionResponseDto })
  @ApiConflictResponse(
    refusal(
      'SUBSCRIPTION_NOT_CANCELABLE: nothing is in effect. CANCEL_IN_PROGRESS: another request is ' +
        'refunding it at this moment',
    ),
  )
  @ApiServiceUnavailableResponse(refusal(BUSY))
  async cancel(
    @Access() access: AccessContext,
    @Body() body: OfficeSelectorDto,
  ): Promise<OfficeSubscriptionResponseDto> {
    return new OfficeSubscriptionResponseDto(await this.billing.cancel(access, body.officeId));
  }

  @Post('undo-cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Undo a cancellation before the paid period ends',
    description:
      'BR-012-19. Also how a new owner of the office continues the plan, with a payment method of ' +
      'their own (BR-012-31).',
  })
  @ApiOkResponse({ type: OfficeSubscriptionResponseDto })
  @ApiConflictResponse(
    refusal(
      'SUBSCRIPTION_NOT_CHANGEABLE: nothing is in effect, or the paid period has ended. ' +
        `${RELEASE_PENDING}. ${METHOD_REQUIRED}`,
    ),
  )
  @ApiServiceUnavailableResponse(refusal(BUSY))
  async undoCancel(
    @Access() access: AccessContext,
    @Body() body: OfficeSelectorDto,
  ): Promise<OfficeSubscriptionResponseDto> {
    return new OfficeSubscriptionResponseDto(await this.billing.undoCancel(access, body.officeId));
  }

  @Post('billing-portal')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'The payment provider page to update the payment method and see invoices',
    description: 'BR-012-10. Also for an office whose plan has ended.',
  })
  @ApiOkResponse({ type: RedirectUrlResponseDto })
  @ApiNotFoundResponse(refusal(`${NOT_YOURS}. ${NO_PLAN}`))
  @ApiConflictResponse(refusal(RELEASE_PENDING))
  @ApiBadGatewayResponse(
    refusal('BILLING_PORTAL_FAILED: the payment provider could not open the page'),
  )
  async billingPortal(
    @Access() access: AccessContext,
    @Body() body: OfficeSelectorDto,
  ): Promise<RedirectUrlResponseDto> {
    return new RedirectUrlResponseDto(
      (await this.billing.billingPortal(access, body.officeId)).url,
    );
  }
}
