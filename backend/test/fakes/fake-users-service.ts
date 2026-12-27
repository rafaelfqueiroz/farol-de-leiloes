import type { ClientSession } from 'mongoose';
import type { Clock } from '../../src/common/clock/clock.js';
import { normalizeEmail } from '../../src/common/normalize-email.js';
import { DomainError } from '../../src/common/errors/domain-error.js';
import {
  consentResetAfterLink,
  credentialVersionAfterLink,
  decideGoogleLink,
} from '../../src/users/domain/google-link.js';
import { credentialVersionOf } from '../../src/users/domain/credential-version.js';
import {
  type AccountEmailEntry,
  type AccountEmailLimitField,
  claimAccountEmail,
  releaseAccountEmailWait,
} from '../../src/users/domain/account-email-limit.js';
import {
  abandonedPendingCutoff,
  isAccountActive,
  type UserAccount,
} from '../../src/users/user-account.js';
import type { UsersService } from '../../src/users/users.service.js';

/** An account as the fake stores it: the public contract plus the secrets the real document holds. */
export type FakeAccount = UserAccount & {
  password?: string;
  googleId?: string;
  recoveryEmailSentAt?: AccountEmailEntry[];
  confirmationEmailSentAt?: AccountEmailEntry[];
};

/** What a fake transaction hands its work; the effects of the specs only pass it on. */
const FAKE_SESSION = {} as ClientSession;

type FakeLinkOutcome =
  | { result: 'linked_confirmed' | 'linked_unconfirmed'; account: FakeAccount }
  | { result: 'inactive' | 'google_conflict' | 'not_found' };

type Args<K extends keyof UsersService> = Parameters<UsersService[K]>;

/** The slice of `UsersService` that `AuthService` calls, with the real parameter types (TS-03). */
interface UsersPort {
  findByGoogleId(...args: Args<'findByGoogleId'>): Promise<FakeAccount | null>;
  createGoogleAccount(...args: Args<'createGoogleAccount'>): Promise<FakeAccount>;
  linkGoogleIdentity(...args: Args<'linkGoogleIdentity'>): Promise<FakeLinkOutcome>;
  findById(...args: Args<'findById'>): Promise<FakeAccount | null>;
  findByIdFull(...args: Args<'findByIdFull'>): Promise<FakeAccount | null>;
  findByEmail(...args: Args<'findByEmail'>): Promise<FakeAccount | null>;
  validatePassword(...args: Args<'validatePassword'>): Promise<FakeAccount | null>;
  verifyPassword(...args: Args<'verifyPassword'>): Promise<FakeAccount | null>;
  update(...args: Args<'update'>): Promise<FakeAccount>;
  updateProfile(...args: Args<'updateProfile'>): Promise<FakeAccount>;
  setPassword(...args: Args<'setPassword'>): Promise<FakeAccount>;
  createLocalAccount(...args: Args<'createLocalAccount'>): Promise<FakeAccount>;
  changePassword(...args: Args<'changePassword'>): Promise<FakeAccount>;
  confirmEmail(...args: Args<'confirmEmail'>): Promise<boolean>;
  markWhatsappPromptAnswered(...args: Args<'markWhatsappPromptAnswered'>): Promise<void>;
  discardUnfinishedSignup(...args: Args<'discardUnfinishedSignup'>): Promise<boolean>;
  activateAccount(...args: Args<'activateAccount'>): Promise<boolean>;
  discardAbandonedPending(...args: Args<'discardAbandonedPending'>): Promise<string | null>;
  namesOf(...args: Args<'namesOf'>): Promise<Map<string, string>>;
  contactsOf(...args: Args<'contactsOf'>): Promise<Map<string, { name: string; email: string }>>;
  claimAccountEmail(...args: Args<'claimAccountEmail'>): Promise<AccountEmailEntry[] | null>;
  releaseAccountEmailWait(...args: Args<'releaseAccountEmailWait'>): Promise<void>;
  accountEmailRequests(...args: Args<'accountEmailRequests'>): Promise<AccountEmailEntry[]>;
}

/**
 * TS-03: an in-memory fake of what `AuthService` needs from `UsersService`. Passwords are kept
 * and compared as plain text — the hashing is `UsersService`'s concern and tested there. Inject
 * it with `fake as unknown as UsersService`; `implements UsersPort` keeps its signatures tied to
 * the real service, so a signature change breaks this file at compile time.
 */
export class FakeUsersService implements UsersPort {
  readonly accounts = new Map<string, FakeAccount>();
  private nextId = 1;

  /** `clock` stamps `createdAt`: the spec's own fake clock, so a `pending` account ages (TS-06). */
  constructor(private readonly clock: Clock) {}

  /** Seeds an account directly, bypassing `create`. */
  seed(account: FakeAccount): FakeAccount {
    this.accounts.set(accountId(account), account);
    return account;
  }

  /** Like the real one: the account is created `pending`; nothing is removed to make room. */
  async createLocalAccount(input: Args<'createLocalAccount'>[0]): Promise<FakeAccount> {
    return this.add({ ...input, providers: ['local'], emailVerified: false }, this.clock.now());
  }

  async createGoogleAccount(input: Args<'createGoogleAccount'>[0]): Promise<FakeAccount> {
    return this.add(
      {
        email: input.email,
        name: input.name,
        googleId: input.googleId,
        providers: ['google'],
        emailVerified: true,
      },
      this.clock.now(),
    );
  }

  private async add(
    input: { email: string; name: string; password?: string } & Pick<
      FakeAccount,
      'providers' | 'emailVerified' | 'googleId'
    >,
    now: Date,
  ): Promise<FakeAccount> {
    if (await this.findByEmail(input.email)) throw new DomainError('EMAIL_ALREADY_REGISTERED');
    return this.seed({
      ...input,
      _id: `64b0000000000000000000${String(this.nextId++).padStart(2, '0')}`,
      email: normalizeEmail(input.email),
      providers: [...input.providers],
      status: 'pending', // SPEC-010 BR-010-01: usable only after `activateAccount`
      createdAt: now,
      updatedAt: now,
    });
  }

  async claimAccountEmail(
    userId: string,
    field: AccountEmailLimitField,
    now: Date,
  ): Promise<AccountEmailEntry[] | null> {
    const account = this.accounts.get(userId);
    if (!account || !isAccountActive(account)) return null;
    const claimed = claimAccountEmail(account[field] ?? [], now);
    if (claimed) account[field] = claimed;
    return claimed;
  }

  async releaseAccountEmailWait(
    userId: string,
    field: AccountEmailLimitField,
    claimedAt: Date,
  ): Promise<void> {
    const account = this.accounts.get(userId);
    const entries = account?.[field];
    if (!account || !entries) return;
    account[field] = releaseAccountEmailWait(entries, claimedAt);
  }

  async accountEmailRequests(
    userId: string,
    field: AccountEmailLimitField,
  ): Promise<AccountEmailEntry[]> {
    return [...(this.accounts.get(userId)?.[field] ?? [])];
  }

  async findByGoogleId(googleId: string): Promise<FakeAccount | null> {
    return [...this.accounts.values()].find((a) => a.googleId === googleId) ?? null;
  }

  /** The same table as `UsersService.linkGoogleIdentity`, read through `decideGoogleLink`. */
  async linkGoogleIdentity(
    userId: string,
    { googleId, name }: { googleId: string; name: string },
    now: Date,
  ): Promise<FakeLinkOutcome> {
    const account = this.accounts.get(userId);
    if (!account) return { result: 'not_found' };
    const decision = decideGoogleLink(account, googleId);
    if (decision === 'inactive' || decision === 'google_conflict') return { result: decision };
    account.credentialVersion = credentialVersionAfterLink(account.credentialVersion, decision);
    // SPEC-010: the takeover of an unconfirmed account moves the consent generation and clears the
    // one-time WhatsApp answer, as the real pipeline update does.
    const reset = consentResetAfterLink(account.consentResetAt, decision, now);
    if (reset) account.consentResetAt = reset;
    if (decision === 'linked_unconfirmed') {
      delete account.whatsappPromptAnsweredAt;
      account.takeoverCleanupDue = true;
    }
    account.googleId = googleId;
    account.emailVerified = true;
    if (decision === 'linked_unconfirmed') {
      account.name = name;
      delete account.phone;
      delete account.password;
      account.providers = account.providers.filter((p) => p !== 'local');
    }
    if (!account.providers.includes('google')) account.providers.push('google');
    return { result: decision, account };
  }

  /** As the real one: only while marked, and a removal that fails leaves the mark. */
  async completeTakeoverCleanup(
    userId: string,
    remove: (session: ClientSession) => Promise<void>,
  ): Promise<void> {
    const account = this.accounts.get(userId);
    if (!account?.takeoverCleanupDue) return;
    await remove(FAKE_SESSION);
    delete account.takeoverCleanupDue;
  }

  async findById(id: string): Promise<FakeAccount | null> {
    return this.accounts.get(id) ?? null;
  }

  async findByIdFull(id: string): Promise<FakeAccount | null> {
    return this.findById(id);
  }

  async findByEmail(email: string): Promise<FakeAccount | null> {
    return [...this.accounts.values()].find((a) => a.email === normalizeEmail(email)) ?? null;
  }

  /**
   * Like the real one: only an account with the `local` provider and a stored password qualifies.
   * It answers a snapshot of the account, as a database read would, so a caller that keeps it
   * holds the credential version it proved even if the account moves on afterwards.
   */
  async validatePassword(email: string, password: string): Promise<FakeAccount | null> {
    const account = await this.verifyPassword(email, password);
    return account !== null && isAccountActive(account) ? account : null;
  }

  /** The account whose password this is whatever its status (SPEC-009 BR-009-20); a snapshot, like `validatePassword`. */
  async verifyPassword(email: string, password: string): Promise<FakeAccount | null> {
    const account = await this.findByEmail(email);
    const signsInByPassword =
      account?.providers.includes('local') === true && account.password !== undefined;
    return account !== null && signsInByPassword && account.password === password
      ? { ...account, providers: [...account.providers] }
      : null;
  }

  /** As the real one: the names of the accounts that exist, by id. */
  async namesOf(userIds: Args<'namesOf'>[0]): Promise<Map<string, string>> {
    return new Map([...(await this.contactsOf(userIds))].map(([id, { name }]) => [id, name]));
  }

  async contactsOf(
    userIds: Args<'contactsOf'>[0],
  ): Promise<Map<string, { name: string; email: string }>> {
    return new Map(
      userIds.flatMap((id) => {
        const account = this.accounts.get(id);
        return account ? [[id, { name: account.name, email: account.email }]] : [];
      }),
    );
  }

  async update(id: string, dto: Args<'update'>[1]): Promise<FakeAccount> {
    const account = this.accounts.get(id);
    if (!account) throw new DomainError('USER_NOT_FOUND');
    Object.assign(account, dto);
    return account;
  }

  async updateProfile(
    id: string,
    profile: Args<'updateProfile'>[1],
    expectedCredentialVersion: number,
  ): Promise<FakeAccount> {
    const account = this.accounts.get(id);
    // like the real filter: the account, active and at the session's version, or nothing
    if (
      !account ||
      !isAccountActive(account) ||
      credentialVersionOf(account) !== expectedCredentialVersion
    ) {
      throw new DomainError('UNAUTHENTICATED');
    }
    if (profile.name !== undefined) account.name = profile.name;
    if (profile.phone === null) delete account.phone;
    else if (profile.phone !== undefined) account.phone = profile.phone;
    return account;
  }

  /** DL-001-02: bumps the credential version; fenced on `expected` when it is given. */
  async setPassword(userId: string, newPassword: string, expected?: number): Promise<FakeAccount> {
    const account = this.accounts.get(userId);
    const usable = account !== undefined && isAccountActive(account);
    if (expected !== undefined && (!usable || credentialVersionOf(account) !== expected)) {
      throw new DomainError('UNAUTHENTICATED');
    }
    if (!account || !usable) throw new DomainError('USER_NOT_FOUND');
    account.password = newPassword;
    account.credentialVersion = credentialVersionOf(account) + 1;
    if (!account.providers.includes('local')) account.providers.push('local');
    return account;
  }

  /** DL-001-02: fenced on the version and on the `local` provider, and bumps the version. */
  async changePassword(
    userId: string,
    newPassword: string,
    expected: number,
  ): Promise<FakeAccount> {
    const account = this.accounts.get(userId);
    if (
      !account ||
      !isAccountActive(account) ||
      credentialVersionOf(account) !== expected ||
      !account.providers.includes('local')
    ) {
      throw new DomainError('UNAUTHENTICATED');
    }
    account.password = newPassword;
    account.credentialVersion = credentialVersionOf(account) + 1;
    return account;
  }

  async confirmEmail(userId: string, email: string): Promise<boolean> {
    const account = this.accounts.get(userId);
    if (account?.email !== normalizeEmail(email) || !isAccountActive(account)) return false;
    account.emailVerified = true;
    return true;
  }

  /** Set once, like the real conditional update, and only under the generation it was given under. */
  async markWhatsappPromptAnswered(
    userId: string,
    at: Date,
    consentResetAt: Date | null,
  ): Promise<void> {
    const account = this.accounts.get(userId);
    const sameGeneration =
      (account?.consentResetAt?.getTime() ?? null) === (consentResetAt?.getTime() ?? null);
    if (account && sameGeneration && account.whatsappPromptAnsweredAt === undefined) {
      account.whatsappPromptAnsweredAt = at;
    }
  }

  /** Like the real one: only a `pending` account is deleted. */
  async discardUnfinishedSignup(userId: string): Promise<boolean> {
    const account = this.accounts.get(userId);
    if (account?.status !== 'pending') return false;
    return this.accounts.delete(userId);
  }

  /** Like the real one: the one transition `pending` → `active`. */
  async activateAccount(userId: string): Promise<boolean> {
    const account = this.accounts.get(userId);
    if (account?.status !== 'pending') return false;
    account.status = 'active';
    return true;
  }

  /** Like the real one: deletes the `pending` account older than the window that holds the key. */
  async discardAbandonedPending(
    key: Args<'discardAbandonedPending'>[0],
    now: Date,
  ): Promise<string | null> {
    const cutoff = abandonedPendingCutoff(now).getTime();
    for (const [id, account] of this.accounts) {
      const holds =
        'email' in key
          ? account.email === normalizeEmail(key.email)
          : account.googleId === key.googleId;
      if (holds && account.status === 'pending' && account.createdAt.getTime() < cutoff) {
        this.accounts.delete(id);
        return id;
      }
    }
    return null;
  }
}

function accountId(account: FakeAccount): string {
  return typeof account._id === 'string' ? account._id : account._id.toHexString();
}
