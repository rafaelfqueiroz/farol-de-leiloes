// SPEC-010 BR-010-01 (#182): the acceptance and WhatsApp rows of a sign-up that never completed are
// deleted with its account. The guard is the point: nothing is deleted while an account has the id.
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../test/fakes/fake-clock.js';
import { FakeUsersService } from '../../test/fakes/fake-users-service.js';
import { wirePrivacy } from '../../test/support/privacy-services.js';
import type { UsersService } from '../users/users.service.js';

const GONE = '64b7f0000000000000000001';
const OTHER = '64b7f0000000000000000002';

async function build() {
  const clock = new FakeClock();
  const users = new FakeUsersService(clock);
  const privacy = wirePrivacy(clock, users as unknown as UsersService);
  for (const userId of [GONE, OTHER]) {
    await privacy.consents.recordAcceptance(
      userId,
      { terms: '0.1', privacy: '0.1' },
      'signup_email',
    );
    await privacy.whatsappRepo.insert({
      userId,
      action: 'declined',
      method: 'signup',
      textVersion: '1',
      at: clock.now(),
      consentResetAt: null,
    });
  }
  const owners = () => ({
    consents: [...new Set(privacy.consentsRepo.rows.map((row) => row.userId))],
    whatsapp: [...new Set(privacy.whatsappRepo.rows.map((row) => row.userId))],
  });
  return { users, privacy, owners };
}

describe('UnfinishedSignupRecordsService.discard', () => {
  it('deletes both kinds of rows of an id no account has, and nobody else’s', async () => {
    const ctx = await build();

    await ctx.privacy.unfinishedSignups.discard(GONE);

    expect(ctx.owners()).toEqual({ consents: [OTHER], whatsapp: [OTHER] });
  });

  it.each(['pending', 'active', 'deactivated', 'closed'] as const)(
    'deletes nothing while a %s account has the id',
    async (status) => {
      const ctx = await build();
      ctx.users.seed({
        _id: GONE,
        email: 'a@example.test',
        name: 'Ana',
        providers: ['local'],
        status,
        createdAt: new Date(),
      } as Parameters<FakeUsersService['seed']>[0]);

      await ctx.privacy.unfinishedSignups.discard(GONE);

      expect(ctx.owners()).toEqual({ consents: [GONE, OTHER], whatsapp: [GONE, OTHER] });
    },
  );

  it('still deletes the WhatsApp rows when the acceptances fail, and reports the failure', async () => {
    const ctx = await build();
    ctx.privacy.consentsRepo.failDeletesWith = new Error('db down');

    await expect(ctx.privacy.unfinishedSignups.discard(GONE)).rejects.toThrow('db down');

    expect(ctx.owners()).toEqual({ consents: [GONE, OTHER], whatsapp: [OTHER] });
  });
});
