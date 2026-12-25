// SPEC-008 BR-008-23 (#8): the digest's accounts are those with favorites or with alerts on; each
// reader pages them by account id and this merges the two pages. Pure (AR-05).

/** A page of account ids, as the job readers answer one. */
export interface AccountPage {
  accountIds: string[];
  /** Pass as `after` for the next page; null when this page was the last. */
  next: string | null;
}

/** Both pages must have been read after the same id and with the same `limit`. */
export function mergeAccountPages(
  first: AccountPage,
  second: AccountPage,
  limit: number,
): AccountPage {
  const all = [...new Set([...first.accountIds, ...second.accountIds])].sort();
  const accountIds = all.slice(0, limit);
  const more = all.length > limit || first.next !== null || second.next !== null;
  return { accountIds, next: (more && accountIds[accountIds.length - 1]) || null };
}
