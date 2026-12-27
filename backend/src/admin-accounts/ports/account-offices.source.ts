// SPEC-009 BR-009-13 seam: the offices named in the admin's account record. The interface and what it
// promises are in offices/contracts/account-offices.source.ts; the real implementation is
// StoredAccountOfficesSource (offices/).
//
// It is not an access source: it grants nothing and only names. It is therefore bound in
// AdminAccountsModule, not in AccessModule (test/structural/access-source-bindings.spec.ts lists the
// access sources only). The PR that opens offices replaces the default below.
import type {
  AccountOffice,
  AccountOfficesSource,
} from '../../offices/contracts/account-offices.source.js';

export const ACCOUNT_OFFICES_SOURCE = Symbol('ACCOUNT_OFFICES_SOURCE');

/** While offices are closed: no account is a member of any office. */
export class NoAccountOfficesSource implements AccountOfficesSource {
  officesOf(): Promise<readonly AccountOffice[]> {
    return Promise.resolve([]);
  }
}
