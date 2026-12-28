// SPEC-010 BR-010-05: GET /auth/me reports the documents still to accept only while the server
// enforces the acceptance (TERMS_ENFORCEMENT_ENABLED), read once from the typed config (AR-42).
// The whatsappPromptPending question does not depend on it (BR-010-27).
import { describe, expect, it, vi } from 'vitest';
import { anAccessContext } from '../../test/fakes/fake-access-sources.js';
import { testConfigService } from '../../test/support/test-env.js';
import { AuthController } from './auth.controller.js';
import type { AuthService } from './auth.service.js';
import type { AuthenticatedUser } from './interfaces/auth.interface.js';
import type { ConsentsService } from '../privacy/consents.service.js';

const PENDING = [{ type: 'terms', version: '0.2' }] as const;
const user = {
  userId: 'u1',
  email: 'ana@example.test',
  name: 'Ana',
  emailVerified: true,
  providers: ['local'],
  credentialVersion: 0,
  whatsappPromptPending: true,
} as unknown as AuthenticatedUser;
const access = await anAccessContext('u1');

function controller(enforced: boolean) {
  const pendingFor = vi.fn().mockResolvedValue(PENDING);
  const consents = { pendingFor } as unknown as ConsentsService;
  const config = testConfigService({ TERMS_ENFORCEMENT_ENABLED: String(enforced) });
  return { pendingFor, controller: new AuthController({} as AuthService, config, consents) };
}

describe('GET /auth/me and the office role (SPEC-011 BR-011-05)', () => {
  const roleOf = async (...given: Parameters<typeof anAccessContext>) =>
    (await controller(false).controller.getProfile(user, await anAccessContext(...given)))
      .officeRole;

  it.each(['owner', 'member'] as const)('is the role in the office: %s', async (role) => {
    expect(await roleOf('u1', { memberships: [{ officeId: 'office-a', role }] })).toBe(role);
  });

  it('is null with no office, a self-advised account and an investor included', async () => {
    expect(await roleOf('u1')).toBeNull();
    expect(
      await roleOf('u1', {
        selfAdvised: true,
        clientLinks: [{ officeId: 'office-a', status: 'active' }],
      }),
    ).toBeNull();
  });

  it('BR-002-21: is null for an admin, whatever the source says', async () => {
    const owner = { memberships: [{ officeId: 'office-a', role: 'owner' as const }] };

    expect(await roleOf('u1', owner, true)).toBeNull();
  });
});

describe('GET /auth/me and TERMS_ENFORCEMENT_ENABLED', () => {
  it('on: reports the documents still to accept', async () => {
    const { controller: me, pendingFor } = controller(true);

    const body = await me.getProfile(user, access);

    expect(body.termsAcceptanceRequired).toBe(true);
    expect(body.documents).toEqual([{ type: 'terms', version: '0.2' }]);
    expect(pendingFor).toHaveBeenCalledTimes(1);
  });

  it('off: asks for nothing and reads nothing, but still reports the WhatsApp question', async () => {
    const { controller: me, pendingFor } = controller(false);

    const body = await me.getProfile(user, access);

    expect(body.termsAcceptanceRequired).toBe(false);
    expect(body.documents).toEqual([]);
    expect(body.whatsappPromptPending).toBe(true);
    expect(pendingFor).not.toHaveBeenCalled();
  });
});
