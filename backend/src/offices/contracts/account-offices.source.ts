// SPEC-009 BR-009-13 seam, implemented by SPEC-011 (offices): the NAMES of the offices an account is
// a member of, for the admin's account record. Read now, on every call (AR-13). It grants nothing.
//
// BR-009-16: while an account is deactivated its memberships give no access, but they still EXIST and
// the record shows them, so an implementation lists the account's memberships whatever the account's
// status. The names of the offices are not personal data of the member (an office's name is the
// office's); nothing but `id` and `name` leaves this seam.
//
// The type is here and not beside the token (admin-accounts/ports/account-offices.source.ts), because
// `admin-accounts` will import `offices` to bind the implementation: `offices` importing it back
// would be a cycle (AR-54).

/** An office the account is a member of. */
export interface AccountOffice {
  readonly id: string;
  readonly name: string;
}

export interface AccountOfficesSource {
  /** The offices the account is a member of, whatever the account's status; none if it has none. */
  officesOf(accountId: string): Promise<readonly AccountOffice[]>;
}
