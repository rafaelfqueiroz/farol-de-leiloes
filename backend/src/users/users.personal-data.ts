// SPEC-010 BR-010-08, BR-010-09, BR-010-15 / SC-27: what the account document holds about the person,
// for the export, the "my data" view and the purge.
//
// collect: the profile, how the account signs in and the legacy billing ids still stored (nothing
// reads them, but they ARE personal data held about the person, so the access right shows them,
// SECURITY §9). CPF, date of birth, sex and address are not here: they were erased (migration
// 0011-erase-legacy-profile-fields, BR-010-06) and are not stored. Never the password hash. It
// reads the account of `ctx.accountId` only.
//
// purge: the document is not deleted by a provider: its tombstone is the purge job's LAST step,
// conditional on the claim it holds (UsersService.completePurge), so a crash never leaves a
// half-erased account that a later step cannot tell from a live one. The provider answers 0.
import { Injectable } from '@nestjs/common';
import type { AccessContext } from '../access/access-context.js';
import { DomainError } from '../common/errors/domain-error.js';
import { PersonalDataRegistry } from '../privacy/registry/personal-data-registry.js';
import type { PersonalDataProvider } from '../privacy/contracts/personal-data-provider.js';
import { UserEntity } from './schemas/user.schema.js';
import { UsersService } from './users.service.js';
import type { AccountEmailEntry } from './domain/account-email-limit.js';

/** The export's view of one e-mail limit (BR-001-22, SC-04): each request, and if its send failed. */
function emailRequests(entries: readonly AccountEmailEntry[]) {
  return entries.map(({ at, waitReleased }) => ({ at, sendFailed: waitReleased }));
}

@Injectable()
export class UsersPersonalData implements PersonalDataProvider {
  readonly name = 'account';
  readonly models = [UserEntity.name];

  constructor(
    registry: PersonalDataRegistry,
    private readonly users: UsersService,
  ) {
    registry.register(this);
  }

  async collect(ctx: AccessContext): Promise<Record<string, unknown>> {
    const user = await this.users.findByIdFull(ctx.accountId);
    if (!user) throw new DomainError('USER_NOT_FOUND');
    const providers = Array.from(user.providers ?? []);
    const recoveryEmails = await this.users.accountEmailRequests(
      ctx.accountId,
      'recoveryEmailSentAt',
    );
    const confirmationEmails = await this.users.accountEmailRequests(
      ctx.accountId,
      'confirmationEmailSentAt',
    );
    return {
      id: user._id.toHexString(),
      email: user.email,
      name: user.name,
      phone: user.phone ?? null,
      emailVerified: user.emailVerified === true,
      status: user.status ?? 'active',
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      signIn: {
        // How the account can sign in; the password itself, hashed or not, is never exported.
        methods: [
          ...(providers.includes('local') ? ['password'] : []),
          ...(providers.includes('google') ? ['google'] : []),
        ],
        googleId: user.googleId ?? null,
      },
      // BR-010-27, DL-001-02: instants about the consent records, not their content.
      whatsappPromptAnsweredAt: user.whatsappPromptAnsweredAt ?? null,
      consentResetAt: user.consentResetAt ?? null,
      // BR-001-22, SC-04: the e-mail limits: each request held, and whether its send failed.
      recoveryEmailRequests: emailRequests(recoveryEmails),
      confirmationEmailRequests: emailRequests(confirmationEmails),
      // Superseded by the office subscription (SPEC-012 BR-012-14); stored, never written now.
      legacyBilling: {
        role: user.role ?? null,
        subscriptionStatus: user.subscriptionStatus ?? null,
        stripeCustomerId: user.stripeCustomerId ?? null,
        stripeSubscriptionId: user.stripeSubscriptionId ?? null,
      },
    };
  }

  purge(): Promise<{ deleted: number }> {
    return Promise.resolve({ deleted: 0 });
  }
}
