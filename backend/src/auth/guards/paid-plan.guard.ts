import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { DomainError } from '../../common/errors/domain-error.js';
import type { AuthenticatedUser } from '../interfaces/auth.interface.js';

/** The plan tiers that pay (SPEC-006 BR-006-01, D-64). Anything else, `'admin'` included, is free. */
export const PAID_PLAN_TIERS: readonly string[] = ['standard', 'premium'];

/**
 * #220, PRD D-64, SPEC-002 BR-002-23: the route needs a paying subscriber, Standard or Premium. The
 * plan tier is `AuthenticatedUser.role`, read from the database on every request by JwtStrategy
 * (BR-001-17), so a downgrade takes effect at once and the frontend lock is only UX (AR-51, SC-07).
 * The admin capability is no plan: an admin on the Free plan is refused like any Free account.
 *
 * - no authenticated user (the JWT guard did not run): UNAUTHENTICATED (401), fail closed;
 * - a plan that is not paid: PLAN_NOT_ALLOWED (403).
 *
 * Use it through `@RequiresPaidPlan()`, and list it BEFORE a throttler guard so a refused request
 * never counts against the limit. SPEC-012 moves this check to the plan entitlements
 * (EntitlementGuard), as reminders.service.ts does for its channels.
 */
@Injectable()
export class PaidPlanGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const { user } = context.switchToHttp().getRequest<{ user?: AuthenticatedUser }>();
    if (!user) throw new DomainError('UNAUTHENTICATED');
    if (!PAID_PLAN_TIERS.includes(user.role)) throw new DomainError('PLAN_NOT_ALLOWED');
    return true;
  }
}
