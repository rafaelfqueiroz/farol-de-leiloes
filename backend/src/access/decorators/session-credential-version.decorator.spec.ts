// DL-001-02: the credential version of the request's session, for a fenced write.
import { describe, expect, it } from 'vitest';
import { DomainError } from '../../common/errors/domain-error.js';
import { sessionCredentialVersionOf } from './session-credential-version.decorator.js';

describe('sessionCredentialVersionOf (DL-001-02)', () => {
  it('answers the version of the signed-in session, 0 included', () => {
    expect(sessionCredentialVersionOf({ user: { credentialVersion: 3 } })).toBe(3);
    expect(sessionCredentialVersionOf({ user: { credentialVersion: 0 } })).toBe(0);
  });

  it.each([[{}], [{ user: {} }]])('refuses a request with none as UNAUTHENTICATED', (request) => {
    expect(() => sessionCredentialVersionOf(request)).toThrow(new DomainError('UNAUTHENTICATED'));
  });
});
