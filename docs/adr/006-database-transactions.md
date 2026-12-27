# ADR-006 — MongoDB transactions, and a replica set in every environment

**Status:** Accepted (2026-11-30); supersedes the statement in [ADR-002](002-hosting-and-environments.md) that the backend uses no transactions
**Date:** 2026-11-30
**Related:** SPEC-009 (BR-009-15, BR-009-16, BR-009-17, BR-009-19), AR-15, [ADR-002](002-hosting-and-environments.md), [ADR-005](005-office-subscriptions-on-stripe.md), #9

## Context

[ADR-002](002-hosting-and-environments.md) lists, among what keeps the application free to move between hosts, that the backend uses no Atlas Search, vector search or transactions. [ADR-005](005-office-subscriptions-on-stripe.md) designed office subscriptions without transactions, because the Compose and local databases were not replica sets.

Account deactivation and reactivation (SPEC-009) write more than one document and must not stop half way:

- the account's status;
- the entry in the account's status history, which is insert-only and is the record of who did it and when, and the reason an admin wrote, kept apart so that the account's purge can delete it (SPEC-010 BR-010-15);
- a write on the acting admin's own account, which makes two admins deactivating each other conflict, so that account administration never ends with no active admin (BR-009-19).

MongoDB runs a multi-document transaction only on a replica set or a sharded cluster.

## Options

- **A transaction.** The writes commit together or not at all, and the conflict between two admins is detected by the database. It needs a replica set wherever deactivation runs.
- **No transaction, with ordered conditional writes and a repair path.** Works on a standalone server. A crash between writes leaves a status with no history entry, or an entry for a change that did not happen in an insert-only collection. The mutual-deactivation case needs a separate lock with an expiry, and each of these needs its own repair and tests.

## Decision

Use a transaction. The backend may use MongoDB transactions, and MongoDB is a **replica set in every environment**: production, CI, the E2E stack, Testcontainers and a developer's machine. A single-node set is enough.

A single conditional write stays the first choice (AR-15). A transaction is for a change to several documents that must not be left half done.

This replaces only the "no transactions" statement of ADR-002. Its hosting decision stands, and so does the rest of that sentence: transactions are part of MongoDB itself, on any host that runs a replica set, not a feature of one vendor.

## Consequences

- A status change and its history cannot drift apart.
- A standalone MongoDB answers deactivation and reactivation with 500. Atlas is a replica set; a local server is started with `--replSet` and initiated once ([DEVELOPMENT](../guidelines/DEVELOPMENT.md), local setup). A self-hosted database would have to be a replica set too.
- Later addition (#194): account closure and `grant-admin --revoke` use a transaction too, to keep an active admin (BR-009-19).
- Later addition (#11): what a feature needs to be true for an account to close is checked inside both closing transactions, after the write on the account (closure guards, BR-010-13). The members and the ownership of one office change one at a time, by a counter on the office that each of those transactions writes first.
- The driver runs a transaction's callback again on a transient error, so everything inside it must use the session and have no effect outside the database. E-mails, provider calls and logs of success stay outside.
- Work that is not part of the atomic change stays outside and must be safe to repeat, as the cancelling of due reminders at reactivation is (BR-009-17).
- ADR-005's design is unchanged. It names a replica set as a reason to reopen some of its choices; this record does not reopen them.
