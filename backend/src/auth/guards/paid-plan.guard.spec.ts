// #220, PRD D-64, SPEC-002 BR-002-23: the guard that keeps a route to Standard and Premium accounts.
import 'reflect-metadata';
import type { ExecutionContext } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { AiController } from '../../ai/ai.controller.js';
import { DomainError } from '../../common/errors/domain-error.js';
import { REQUIRES_ACCESS } from '../decorators/public.decorator.js';
import type { AuthenticatedUser } from '../interfaces/auth.interface.js';
import { PaidPlanGuard } from './paid-plan.guard.js';

const contextFor = (user?: Partial<AuthenticatedUser>) =>
  ({
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  }) as unknown as ExecutionContext;

describe('PaidPlanGuard', () => {
  const guard = new PaidPlanGuard();

  it.each(['standard', 'premium'])('lets a %s account through', (role) => {
    expect(guard.canActivate(contextFor({ role }))).toBe(true);
  });

  it.each([
    ['free', 'free'],
    ['an admin role, which is no plan (BR-002-23)', 'admin'],
    ['an unknown role', 'gold'],
    ['an empty role', ''],
  ])('refuses %s with PLAN_NOT_ALLOWED', (_name, role) => {
    expect(() => guard.canActivate(contextFor({ role, isAdmin: true }))).toThrow(
      new DomainError('PLAN_NOT_ALLOWED'),
    );
  });

  it('refuses a request with no user with UNAUTHENTICATED (fail closed)', () => {
    expect(() => guard.canActivate(contextFor(undefined))).toThrow(
      new DomainError('UNAUTHENTICATED'),
    );
  });

  it('runs on the AI search route before its throttler, and the route is not public (SC-07)', () => {
    const handler = AiController.prototype.extractParams;
    const guards = (Reflect.getMetadata('__guards__', handler) ?? []) as { name: string }[];
    expect(guards.map((g) => g.name)).toEqual(['PaidPlanGuard', 'AiSearchThrottlerGuard']);
    expect(Reflect.getMetadata(REQUIRES_ACCESS, handler)).toBe(true);
  });
});
