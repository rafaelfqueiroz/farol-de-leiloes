// DL-001-02: the credential version the request's session was opened with (JwtStrategy puts it on
// the authenticated user), for a write that must not outlive a credential change. Here, in the
// shared module, so any module's controller may ask for it (AR-53).
import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { DomainError } from '../../common/errors/domain-error.js';

export interface RequestWithSession {
  user?: { credentialVersion?: number };
}

/** A request with no signed-in session is refused, never read as version 0. */
export function sessionCredentialVersionOf(request: RequestWithSession): number {
  const version = request.user?.credentialVersion;
  if (version === undefined) throw new DomainError('UNAUTHENTICATED');
  return version;
}

/** `@SessionCredentialVersion() version: number`. */
export const SessionCredentialVersion = createParamDecorator(
  (_data: unknown, context: ExecutionContext) =>
    sessionCredentialVersionOf(context.switchToHttp().getRequest<RequestWithSession>()),
);
