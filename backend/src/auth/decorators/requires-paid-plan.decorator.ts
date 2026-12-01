// #220, D-64: a route behind PaidPlanGuard needs a signed-in Standard or Premium account. Sets
// REQUIRES_ACCESS (SC-07), so the route authenticates even inside a @Public() controller, applies the
// guard, and documents the 403 in the OpenAPI document (AR-33); the 401 is @ApiJwtAuth() on the
// controller, as for every authenticated route. The guard runs after the global JwtAuthGuard.
import { applyDecorators, UseGuards } from '@nestjs/common';
import { ApiForbiddenResponse } from '@nestjs/swagger';
import { ErrorResponseDto } from '../../common/errors/error-response.dto.js';
import { PaidPlanGuard } from '../guards/paid-plan.guard.js';
import { RequiresAccess } from './public.decorator.js';

export function RequiresPaidPlan() {
  return applyDecorators(
    RequiresAccess(),
    UseGuards(PaidPlanGuard),
    ApiForbiddenResponse({
      description: 'PLAN_NOT_ALLOWED: the account is not on a Standard or Premium plan (D-64)',
      type: ErrorResponseDto,
    }),
  );
}
