import type {
  MemberContact,
  OfficeMembersSource,
  PresentOwner,
} from '../../src/offices/contracts/office-members.source.js';

/** TS-03: who is in an office, as a spec states it. An office it was not told about has nobody. */
export class FakeOfficeMembers implements OfficeMembersSource {
  readonly contacts = new Map<string, readonly MemberContact[]>();
  private readonly owners = new Map<string, PresentOwner>();
  /** Runs before each answer of `presentOwner`: a spec passes the office on at that moment. */
  onPresentOwner: (() => Promise<void> | void) | undefined;

  /** The account owns the office now; null leaves it with no owner. */
  owns(officeId: string, accountId: string | null, name = 'Titular Teste'): this {
    if (accountId === null) this.owners.delete(officeId);
    else this.owners.set(officeId, { accountId, name, email: `${accountId}@example.test` });
    return this;
  }

  memberContacts(officeId: string): Promise<readonly MemberContact[]> {
    return Promise.resolve(this.contacts.get(officeId) ?? []);
  }

  async presentOwner(officeId: string): Promise<PresentOwner | null> {
    await this.onPresentOwner?.();
    return this.owners.get(officeId) ?? null;
  }
}
