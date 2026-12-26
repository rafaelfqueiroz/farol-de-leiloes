# Plan: #169 — Remove the account's legacy plan fields (`role`, `subscriptionStatus`, `stripe*`)

| | |
|---|---|
| **Scope** | [#169](https://github.com/rafaelfqueiroz/farol-de-leiloes/issues/169) |
| **Spec** | None of its own. Rules: AR-28 and AR-29, BR-002-14 and DL-002-03 ([SPEC-002](https://github.com/rafaelfqueiroz/farol-de-leiloes/wiki/SPEC-002-Access-Control-Isolation)), BR-012-06 and BR-012-14 ([SPEC-012](https://github.com/rafaelfqueiroz/farol-de-leiloes/wiki/SPEC-012-Plans-Subscriptions)) |
| **Milestone overview** | [m3.md](m3.md), task T2 |
| **Earlier plans** | None |
| **Status** | Approved once this file is on `main` |
| **Checked against** | `main` at `66043516` and the wiki at `3720c57`, 2026-12-26 |

## 1. Goal and scope

A plan belongs to an office, not to a person (BR-012-06), and personas come from relationships, not from a stored role (BR-002-14). The account still carries four fields from the old model: `role`, `subscriptionStatus`, `stripeCustomerId` and `stripeSubscriptionId`. This removes them from the screens, the API, the code and the stored data. The only change people see is the plan label in the account menu (Q1).

- **In:** the four fields of the `users` collection, everywhere they are used, and their two indexes.
- **Out:**
  - The fields of the same names on `subscriptions` (`backend/src/subscriptions/schemas/subscription.schema.ts:47-50`), which are the office's and stay.
  - Offices, memberships and new account menu items (#11), the grant's undo and the last-admin rule (#314).
- **Depends on:** nothing. #12, which the issue waits for, is closed.
- **Candidates:** None.

## 2. Questions for the owner

| # | Question | Options (recommended first) | Blocks | Answer |
|---|---|---|---|---|
| Q1 | The account menu (the avatar at the top right) shows a plan label under the name and e-mail, such as "Plano Gratuito". It comes from the old fields, which nothing updates any more, so it can never show a real plan. What replaces it? [Mockups of the three options](https://claude.ai/artifact/JA4f6fBVP4WVsVmTa5UpzC) (the owner's private page). | **A. Nothing.** The label goes; name and e-mail stay. Plans belong to offices, and "Assinatura", right below, already opens the office's plan or the plans page. **B. A label only for people in an office:** "Plano do escritório" for a member of an office whose plan is in effect, nothing for everyone else. Nobody sees it until offices open (#11). **C. Always a label:** "Plano do escritório" for those members, "Plano Gratuito" for everyone else, which includes a member whose office's plan has ended and an investor who is a client of an office. | T1 | |

## 3. Implementation details

### 3.1 Current state

**Who still reads the fields**

- **Frontend.** `role` and `subscriptionStatus` are read in `frontend/app/contexts/AuthContext.tsx:366` and `:369`, both with a fallback for an absent value. They feed:
  - the menu's label (`planOf`, `frontend/app/components/patterns/AppShell.tsx:338-342`, shown at `:425-431`);
  - the navigation's "minimum plan" rule (`frontend/app/components/patterns/app-shell-navigation.ts:267`), where every item asks for `free`, that is, any signed-in account;
  - the `RequireRole` page guard (`frontend/app/components/RequireRole.tsx:39`), which no page uses. Only the navigation imports from that file (`app-shell-navigation.ts:30`).
- **API answers.** The sign-in answers and `GET /api/auth/me` carry both fields (`backend/src/auth/dto/auth-response.dto.ts:36-40`, `:141-151`), filled in `backend/src/auth/auth.service.ts:899-900` and `backend/src/auth/strategies/jwt.strategy.ts:97-98`.
- **The admin command.** A revoke also handles an old `role: 'admin'` (`backend/src/access/grant-admin/grant-admin.command.ts:38`, `grant-admin.ts:98`, `backend/src/users/users.service.ts:806-813`). That value grants nothing. The branch only stops a second run of migration 0004 from granting it again (`users.service.ts:780-782`), and the runner never runs a recorded migration twice (AR-29).
- **Privacy.** The export and the "my data" view return the four fields as `legacyBilling` (`backend/src/users/users.personal-data.ts:75-80`). The purge of a closed account removes three of them and keeps `role` (`backend/src/users/domain/account-closure.ts:20-33`).

**Who still writes them**

- The schema's defaults put `role: 'free'` and `subscriptionStatus: null` on every new account (`backend/src/users/schemas/user.schema.ts:144`, `:162-168`).
- The admin revoke writes `role: 'free'` (`users.service.ts:809`).
- The reference workload seed writes both (`backend/scripts/reference-workload/seed.ts:166-169`).
- Nothing writes the two Stripe ids.

**Indexes.** The schema declares `{ role: 1 }` (`user.schema.ts:186`) and a unique, sparse one on `stripeCustomerId` (`:157`).

**No longer true in the issue:** it waits for "the frontend PR of #12" to stop reading the fields. #12 is closed and the reads are still there, so they are part of T1.

### 3.2 Backend

**T1: the product stops using the fields.**

- `role` and `subscriptionStatus` leave the sign-in answers, `GET /api/auth/me`, their interfaces (`backend/src/auth/interfaces/auth.interface.ts:9-10`, `:40-41`) and `UserAccount` (`backend/src/users/user-account.ts:53`, `:59`). `ROLES` and `backend/src/users/subscription-status.ts` go with them.
- The admin revoke becomes one write that clears `isAdmin`. `legacyAdminRole` goes from the command. An account with only the old `role: 'admin'` is then `unchanged`, which is right: it is no admin. The grant's undo stays as it is (#314).
- The schema keeps the four fields as optional, with no default, no `required`, no list of allowed values and no index. No account created from then on has any of them.
- **The export and the purge keep handling them in T1.** The values are still stored, so the person can still see them (BR-010-08) and closing an account still has to erase them (BR-010-15). This is also why the schema still declares them: Mongoose silently drops an unset of a field its schema does not know.
- The seed stops writing them, and `SEED_ACCOUNTS` loses `role`.

**T2: the rest goes with the data.** The four schema fields, `legacyBilling` in the export, and the three entries of the purge list.

No endpoint is added. `backend/src/migrations/0004-*` and `0011-*` do not change: an applied migration is never edited.

### 3.3 Data and migrations

T1: None.

T2: one migration, `<next free number>-users-legacy-billing-contract` (0023 today; #11 may take numbers first), with `contract: true` (AR-28).

- It removes the four fields from every `users` document that has any of them, in the way 0011 does.
- It drops the indexes `role_1` and `stripeCustomerId_1` if they exist, with `dropIndexIfPresent` (`backend/src/migrations/index-swap.ts:83`).
- It is idempotent and logs counts only (SC-15).

**Why two releases.** Migrations run while the previous release is still serving (DV-34). If the fields left the code and the data in one release, an account created in that window would get `role` and `subscriptionStatus` again from the old defaults, and nothing would clean them. With T1 live first, no such write exists.

**Every release from T1 on runs on the migrated data:** its only uses are the export, which answers null, and the purge, whose unset finds nothing.

### 3.4 Frontend

T1 only:

- `AuthContext` loses `role` and `hasSubscription`.
- The navigation's `requires: { plan: 'free' }` becomes a plain "any signed-in account". What each person sees does not change.
- `RequireRole.tsx`, its test and its texts (`requireRole` in `frontend/messages/pt-BR.json:422`) are deleted. The landing page's texts, the top-level `plan` block (`pt-BR.json:1395`), stay.
- The label becomes what Q1 says. Its own text, `patterns.appShell.plan` (`pt-BR.json:90`), is deleted with option A and rewritten with B or C. With B or C the label stays the small outlined chip of today, in `primary` for "Plano do escritório" and `default` for "Plano Gratuito". `personas` already tells whether the account is in an office with a plan in effect (`backend/src/access/domain/personas.ts:68-70`), so no option needs new data. No new page and no new layout: the mockup of Q1 is enough (DS-30).

**Frontend and backend go in the same PR.** A browser tab still open with the previous version falls back to "free" when the fields are absent (`AuthContext.tsx:366`, `:369`): it shows "Plano Gratuito" until it is reloaded, and nothing breaks.

### 3.5 Security and privacy

- Access does not change: admin rights come from `isAdmin` and plan features from the office's plan. No guard reads the four fields.
- Hostile requests that try to set the fields must still be refused (BR-012-14). In T2, when the fields leave the schema, their names move in `backend/test/support/profile-fields.ts` from `PROTECTED` to a list of their own, like `ERASED_PERSONAL`, so those tests keep running.
- LGPD inventory (`docs/guidelines/SECURITY.md:127`, SC-25): T1 updates the row, T2 removes it.
- A `users` document copied back from an old backup would bring the fields back. T2 adds them to step 7 of "Restore: replay the purges" in `docs/runbooks/backup-and-restore.md`, which covers this for 0011.

### 3.6 Tests

**T1**

- Integration: a sign-up by password and one by Google store none of the four fields (read with the driver). The sign-in answers and `/api/auth/me` do not contain `role` or `subscriptionStatus`.
- Integration: a revoke changes only `isAdmin`. The specs of the old branch are replaced (`backend/test/integration/grant-admin.spec.ts:101-125`, `:175`).
- Integration: an account that still has the four values exports them, and its purge removes the same three as today.
- Component: the account menu shows what Q1 decides, and the navigation shows the same items as before for a visitor, an account, an office member and an admin.
- Specs that assert the fields themselves change here too:
  - BR-001-17 (the account is read on every request) stays proven, on `isAdmin`: `access-context.spec.ts:119-134` already does it and gets the rule in its name, so `backend/test/integration/auth-sessions-tokens.spec.ts:513-524` goes. In `backend/src/auth/strategies/jwt.strategy.spec.ts`, any such case that `isAdmin` does not cover yet moves to it.
  - The hostile write of `role: 'admin'` in `operator-injection.spec.ts:443-450` stays and still has to be refused (SC-10): the stored document has no `role`.
  - Corrected to the new result: the `/api/auth/me` answers in `access-context.spec.ts:103` and `:142`, the declared indexes in `backend/src/users/schemas/user-indexes.spec.ts:25`, the fields a purged account keeps in `account-purge.spec.ts:195`, the seeded accounts in `reference-workload-seed.spec.ts:114`, and the old defaults in `operator-injection.spec.ts:473`, `auth-profile-allowlist.spec.ts:66` and `:378`, `auth-google.spec.ts:148-161` and `auth-sessions-tokens.spec.ts:217-222`.
  - Deleted with what they test: `hasSubscription` in `frontend/app/contexts/AuthContext.test.tsx:113-133`, and the cases that pass `role` and `subscriptionStatus` through to an answer.
- The other test changes only take the fields out of test accounts.

**T2**

- Integration, as `erase-legacy-profile-fields-migration.spec.ts` does for 0011: accounts with each field alone, all four and none; both indexes present and absent; a second run changes nothing; every other field, and the same names on `subscriptions`, stay as they were.
- Structural: the four names never become paths of the user schema again, beside the check for the erased personal fields (`backend/test/structural/no-erased-personal-fields.spec.ts`). The existing spec holds the `contract` flag and the runbook's list equal.
- The specs that store an old `role` to prove it grants nothing (`access-context.spec.ts:136`, `ai-extract-params-access.spec.ts:147`) lose those cases: the field no longer exists. `search.spec.ts:325-372` keeps its four callers (BR-005-05) and loses only the `role` write and the check on it.

`account-closure.ts` is in `domain/`, under the 100% branch gate (TS-24). T2 only takes names out of a list there.

## 4. Tasks

| Done | Task | Issue | What it delivers | Rules | Depends on | Level | PR |
|---|---|---|---|---|---|---|---|
| [ ] | T1 | #169 | The product neither uses nor writes the four fields: frontend, API answers, admin revoke, schema defaults and indexes, seed, tests. The account menu's label as Q1 decides. Docs: `ARCHITECTURE.md` (the admin capability in §4, AR-51), `DESIGN.md` §6 (the guard, who sees an item, the avatar menu), `SECURITY.md` §9, `backend/README.md`, and the comment on `RequireRole` in the signed-in pages' `layout.tsx` | AR-28, AR-51, BR-002-14, BR-012-06, BR-012-14, DL-002-03 | Q1 | Standard | |
| [ ] | T2 | #169 | The contract migration, and the fields gone from the schema, the export and the purge. Docs: `ARCHITECTURE.md` (what §4, §13 and the erased-fields note say of these fields), `SECURITY.md` (SC-09, SC-22 and §9), `backend/README.md`, the contract releases in `deploy-and-rollback.md`, with the exception of section 5, step 7 in `backup-and-restore.md`. Closes the issue: this plan Done, its row in `m3.md` ticked | AR-28, AR-29, BR-010-08, BR-010-15, SC-25 | T1 live in production; the owner's check and backup (section 5) | Standard | |

**Models on Claude Code:** the cheapest that meets each level. The owner approves this table with the plan (DV-40).

| Level | Used for | Model and effort | Cost reason |
|---|---|---|---|
| Light | Searches, formatting, running the checks, commit messages | Haiku, low | The cheapest model. These steps follow fixed commands and read their output |
| Standard | Building T1 and T2; the code pass of both | Sonnet, medium | Both follow patterns already in the code (0011, 0019), and most of T1 is removal. The code reviewer's own file already sets this model |
| Deep | The security pass of T1 and T2; this session, for planning and orchestrating | Opus, high | The cheapest model that meets Deep. T1 changes the sign-in answers and the admin command (SC-33); T2 erases data. The owner approved it for the issue sessions on 2026-12-26 |

**Order:** T1, then T2 once T1's deploy is healthy. The tasks of #11 and #314 that edit the same files wait for T1 only. T2 edits just `user.schema.ts`, `users.personal-data.ts` and `account-closure.ts` under `backend/src/users/`, plus the migrations' registry, so nothing waits for it. It does not run at the same time as a task of #11 that edits one of those files or `backend/test/support/profile-fields.ts`.

## 5. Rollout

| Task, or the owner's issue | Migration | Can it be undone? | Backup first? | Owner's steps | New settings and their default |
|---|---|---|---|---|---|
| T1 | None | Yes, redeploy the previous release: it reads an absent `role` as `free` | No | Answer Q1 | None |
| T2 | `users-legacy-billing-contract`, a contract migration | No. The values come back only from the backup, and the deploy job does not roll back past it (DV-33). If the release fails for another reason, fix forward, or redeploy by hand the release that ran just before T2: every release from T1 on runs on the migrated data (3.3). The runbook forbids that in general (`docs/runbooks/deploy-and-rollback.md:197`), so T2's entry there states this exception, and that nothing older than T1 may be redeployed | Yes: a `mongodump`, as in [backup-and-restore.md](../runbooks/backup-and-restore.md) | Before merging T2, in this order: the check below, then the backup | None |

**The owner's check before T2.** An agent cannot read production. If an account still has a Stripe id from the old per-person billing, erasing it removes our only link to that customer at Stripe. In Atlas, count the documents of `users` that match this filter:

```js
{ $or: [{ stripeCustomerId: { $type: 'string' } }, { stripeSubscriptionId: { $type: 'string' } }] }
```

- **Zero:** T2 goes on.
- **Any:** T2 waits. The owner looks the customers up at Stripe and decides what to do with them first, because billing records are kept until their legal period is set (BR-010-22). Only the count is told to an agent, never an id or an address (SC-32).

**How we know it works in production**

- **After T1:** the health check passes, and the owner signs in, sees the menu as Q1 decided and the same navigation as before.
- **After T2:** the migration's log line shows its counts, and the health check passes. The number of accounts changed is at most the number of accounts, and may be lower: accounts created after T1 have none of the fields.

## 6. Rule coverage

| Rule or criterion | Task | Proven by |
|---|---|---|
| The frontend stops reading `role` and `subscriptionStatus` (the issue) | T1 | Component specs of the menu and the navigation; the type check, since both leave the context |
| The auth answers and the DTOs no longer carry them (the issue) | T1 | Integration specs of sign-in and `/api/auth/me` |
| The schema no longer has the fields (the issue) | T1 for defaults and indexes, T2 for the fields | Structural spec on the schema's paths |
| A migration drops the stored values in a later release (the issue, AR-28, AR-29) | T2 | Integration spec of the migration, run twice; the `contract` flag's structural spec |
| BR-012-14: no user can change a plan through an account endpoint | T1, T2 | The hostile-input specs, kept for the four names |
| BR-002-14, DL-002-03: no stored role | T2 | Structural spec on the schema's paths |
| BR-010-08, BR-010-15: the data is shown and erased for as long as it is stored | T1, T2 | Integration specs of the export and the purge in T1; nothing left to show after T2 |

## 7. Decision log

| Date | Decision | Alternatives considered | Who |
|---|---|---|---|
| 2026-12-26 | Two PRs: the code first, then the contract migration in the next release | Three, with the frontend on its own: an open tab already copes with the absent fields, so it adds a deploy and no safety. One: the running release would write the values back during the deploy | This session; approved with this plan |
| 2026-12-26 | The export and the purge keep the fields until the migration erases them | Remove them in T1: the values would still be stored, but not shown or erased | This session; approved with this plan |
| 2026-12-26 | `RequireRole` is deleted | Rewrite it on personas: no page uses it | This session; approved with this plan |

## 8. Others

- **Risks:**
  - T1 touches many test files, because most test accounts carry `role`. The type check finds the ones that build the changed types.
  - #11 adds migrations at the same time. The later PR takes the next free number, and the registry shows the conflict. #11 may also add a field to `user.schema.ts` and classify it in `profile-fields.ts`, which T2 edits too: the two take turns.
- **Follow-ups filed:** None.
- **Notes:** the mockups linked in Q1 are not a frame.
