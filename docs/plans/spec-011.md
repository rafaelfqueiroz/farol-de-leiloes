# Plan: SPEC-011 — Advisor Offices, Members & Clients (the M3 part)

| | |
|---|---|
| **Scope** | #11, task T1 of the milestone overview |
| **Spec** | [SPEC-011](https://github.com/rafaelfqueiroz/farol-de-leiloes/wiki/SPEC-011-Offices-Members-Clients) |
| **Milestone overview** | [m3.md](m3.md) |
| **Earlier plans** | None |
| **Status** | Approved once this file is on `main` |
| **Checked against** | `main` at `66043516` and the wiki at `3720c57`, 2026-12-26 |

Task numbers here (T1 to T11) are this plan's own. The overview's tasks are named by their issue: #169, #314, #320.

## 1. Goal and scope

Once this is live, a person who pays for a first advisor plan gets an office, invites colleagues by e-mail, and registers clients, who join only if they accept. Today a first checkout is refused, because nothing can create an office (`backend/src/subscriptions/subscriptions-billing.service.ts:754`).

- **In:** offices, members and their invitations, clients and their invitations, the person's own list of offices, what an account closure does to all of these, and the PR that opens offices.
- **Out:**
  - BR-011-23 to 26, 28 to 34 and 37: M5, with SPEC-016. BR-011-27 and BR-011-36 are asked in Q6.
  - The parts that need investor profiles (M4), analyses (M4) or journeys (M5). Section 6 names the part of each rule that waits.
  - What a closure does to the paid plan: #320. The admin grant's side of BR-002-21: #314.
- **Depends on:** #1, #2, #8, #12 (Done). The PRs of #169 that remove the legacy fields from the code, for T2 (backend) and T8 (frontend). For T11 only: #269 and #268 done, #314 merged, #320 live.
- **Candidates:** None.

## 2. Questions for the owner

| # | Question | Options (recommended first) | Blocks | Answer |
|---|---|---|---|---|
| Q1 | The spec says an office gets its name when it is created (BR-011-03). But the payment's confirmation creates it, and that carries no name. Where does the name come from? | **A.** Ask before the payment: "Assinar" on the plans page first asks for the office's name. Every invitation then has a real name. It adds one short step to the purchase. **B.** Name it "Escritório de (buyer's name)" and invite the buyer to change it. No extra step, but the person's name stays in the office's name after their account is deleted, unless someone changes it. In both, a name has 1 to 80 characters and nothing that an e-mail program would turn into a link. | T7, T8 | |
| Q2 | When a person leaves an office, their name becomes "usuário removido" plus a fixed code, so that their actions can still be told apart. Is the code one per office, or one per journey? BR-011-07 says per office, BR-010-28 says per journey. | **A.** One code per person in each office, used in the office's records and in all its journeys. This satisfies both rules, and colleagues see the same code everywhere. **B.** A different code in each journey and another in the office's records. Harder to connect a person's actions, also for colleagues who need to. The lawyer still confirms either one (Q-21). | T2 | |
| Q3 | The only member of an office closes their account. You decided that the plan stops renewing or is refunded. What happens to the office's records? | **A.** The office and its clients stay stored, with nobody able to open them. All its pending invitations are cancelled. Clients who accepted still see the office in their list, and can leave it if Q6 is A. No client who accepted, and nothing else the office owns, is deleted (BR-010-16). Clients who never accepted follow Q10. **B.** The same, and the links with its clients also end at once. | T2, T4, T6 | |
| Q4 | An office is read-only because its plan lapsed more than 10 days ago. The spec forbids registering clients and ending links from the office's side, but does not mention client invitations already sent (BR-011-38). | **A.** The office cannot re-send or cancel a client invitation until it pays. The invited person can still accept or decline, because that is their choice. Member invitations keep working in full. **B.** The person cannot accept either, until the office pays. **C.** The office may cancel client invitations, but not re-send them. | T5, T6 | |
| Q5 | A member cancels a client invitation that was not accepted (BR-011-35). What does the client list show then? | **A.** The client becomes "ended": the invitation is dead and the e-mail can be registered again. Cancelling the invitation and removing a client who never accepted are the same single action. An ended client who never accepted leaves the list after the time in Q10. **B.** The client stays "pending", marked "convite cancelado", until a member re-sends the invitation or removes the client. This needs two actions. | T5, T10 | |
| Q6 | Two rules belong to "ending a link", which the PRD puts in phase 2 (M5): declining an invitation (BR-011-27), and the investor leaving an office (BR-011-36). Should they come now? | **A.** Both now. In M3 there are no journeys or profiles, so leaving only changes the link. Without it, a person who accepts cannot get out until M5 except by closing their account. The office ending a link with a client who accepted stays in M5. **B.** Only declining now. The person's list of offices is shown, without the button to leave. **C.** Both in M5. | T6, T9, T10 | |
| Q7 | A person accepts a client invitation in M3. Profiles arrive in M4, journeys in M5 and the investor's portal in M7. What do they see until then? | **A.** Their profile page gains a card, "Escritórios que me atendem", with each office's name and the date they accepted. After accepting, a short text says that the office's work will appear when there is some. **B.** Only the confirmation screen, and no list until M7. | T10 | |
| Q8 | An admin account can be neither a member nor a client (BR-002-21). What happens when one is invited? | **A.** The invitation is sent as usual. When the admin opens it signed in, the page says that an administration account cannot join an office and that they need another account. The office is told nothing. **B.** The office is told that this e-mail cannot be invited, which reveals something about the account. | T4 | |
| Q9 | Someone started paying for a first plan, but the office does not exist yet. The checkout normally closes within 1 hour. If in that time the account became an admin, or joined another office, the paid plan would have no office. How do we prevent it? | **A.** Until the payment is confirmed or the checkout is gone, the account cannot be made an admin (the `grant-admin` command refuses) and cannot accept a member invitation (the page says why). If the provider's expiry notice is lost, the daily check ends the wait, at most about a day later. An account deactivated in that hour is Q17. **B.** Allow both and refund the payment. This adds a new automatic refund. | T7, #314 | |
| Q10 | An invited person may never accept. For how long do we keep the e-mail, and the name the office typed? No rule covers people with no account. | **A.** 30 days after an invitation can no longer be used (accepted, declined, cancelled, replaced or, for a member, expired), its record is deleted. For an accepted one, the membership or the client record keeps the date. A client who did not answer stays on the office's list until a member cancels, as BR-011-35 says. A client who declined, or was cancelled before accepting, leaves the office's list after the same 30 days, with the name the office typed. **B.** The same, and a client who did not answer is also deleted 90 days after the last invitation expired. **C.** Keep everything until the lawyer sets a period. | T4, T5 | |
| Q11 | Any member can make the platform send e-mails to any address. What limits do you want? | **A.** 50 invitations per office in 24 hours, members and clients together, re-sends included. The same address in the same office: 1 every 2 minutes and 5 an hour, as for the confirmation e-mail. An e-mail that failed to go out counts for the office's 50, but the member can try that address again at once. All are settings. **B.** Other numbers. | T4 | |
| Q12 | The privacy policy must state every purpose for which personal data is used (BR-010-02). The present drafts do not cover offices: the e-mail and name of an invited person, and that an office sees its clients' name, e-mail and phone. Should this go into the same text you and the lawyer publish for #269? | **A.** Yes, one publication for both. T4 and T5 add the topics to the draft (`docs/legal/privacy-0.3-draft.md`), and offices open only once it is in force. People then accept a new version once. **B.** Publish the AI text first and a second version for offices before T11. | T4, T5, T11 | |
| Q13 | An invited person with no account creates one on the normal sign-up page, which already asks for the terms and the optional WhatsApp consent. How is that acceptance recorded? BR-010-03 also lists "invitation" as a way. | **A.** By how the account was really created: e-mail or Google. The acceptance of the invitation is recorded on the invitation itself. **B.** As "invitation", which changes the sign-up of both kinds only for this label. | T9 | |
| Q14 | Can a member rename the office while it is read-only? BR-011-03 lets any member rename it. BR-011-38 names the office's name neither among what is blocked nor among what stays allowed. | **A.** No, like the rest of the office's data, until it pays again. **B.** Yes. | T3 | |
| Q15 | The last member cannot leave (BR-011-11). What if the only colleague who would remain has a deactivated account? They are still a member (BR-009-16), but cannot sign in, so nobody could use or cancel the plan. | **A.** Refused: at least one member who can sign in must remain. **B.** Allowed, because a member does remain. | T3 | |
| Q16 | While a client is linked, the office sees the account's own name, e-mail and phone. What does it see after the client leaves? No rule says. | **A.** The name and e-mail the office itself typed when registering. The account's data, phone included, stops being shown. **B.** The account's name and e-mail, without the phone. | T5 | |
| Q17 | An admin deactivates an account after it started paying for a first plan and before the payment is confirmed. The office cannot be created for it. Deactivation cancels no subscription (BR-009-16), but that rule does not speak of a plan with no office. | **A.** The plan waits: it keeps being charged, and the office is created within a day of the reactivation. The daily job counts it as a failure in its log, so you can cancel and refund it by hand in Stripe. It needs both things within about an hour, so it should almost never happen. **B.** The platform cancels and refunds it by itself. Nobody is charged for nothing, but this adds an automatic refund to build and test. | T7 | |

The texts of the screens and of the two e-mails come with the frames (3.4), not here.

## 3. Implementation details

### 3.1 Current state

- **Access seams.** `MEMBERSHIP_SOURCE` and `CLIENT_LINK_SOURCE` answer "none" and may be bound only in `backend/src/access/access.module.ts:57-58`. They are read on every request (`backend/src/access/access-context.ts:297-304`), so a removed member is refused on the next one.
- **Import direction.** `access` is a Platform module, and a Platform module may not import a feature (`backend/eslint-rules/module-layers.mjs`). A new Platform module that uses the scoped repositories would import `access` back, a new cycle, which `backend/test/structural/module-layers.spec.ts` refuses.
- **Read-only offices.** `OwnerScopedRepository` refuses their writes (`backend/src/access/owner-scoped.repository.ts:139`, `:242-259`), with no exception. An existing precedent of a named exception is `releaseByJob` (`backend/src/access/owner-counter.repository.ts:175`).
- **First payment.** The subscription becomes active first, and then the office is requested, outside any transaction (`backend/src/subscriptions/subscriptions.service.ts:539-576`). If that fails, the provider's webhook and the daily reconcile job try again, with no limit and no refund. Nothing reads the buyer's account at that point.
- **Payment customer.** A first checkout reuses the provider's customer of any earlier subscription of the buyer, even one that belongs to an office (`backend/src/subscriptions/subscriptions-billing.service.ts:776-800`), and the billing history and the payment page are read by customer.
- **Closure.** The hook list is fixed and empty (`backend/src/privacy/rights/privacy-rights.module.ts:67`), and `privacy` is a Platform module. Personal-data providers already register themselves through a module that imports nothing (`backend/src/privacy/registry/personal-data-registry.module.ts:4-13`).
- **E-mail.** The always-on event `ADVISOR_INVITATION` exists (`backend/src/notifications/domain/notification-events.ts:50`), with no e-mail type (`backend/src/email/domain/mail-type.ts:5-14`), template or sender. The delivery log needs an account (`backend/src/reminders/schemas/notification-log.schema.ts:44-50`), and an invited person may have none.
- **Return after sign-in.** `safeNextPath` refuses a `#` (`frontend/lib/safe-redirect.ts:12`), so a token in the link's fragment does not survive a sign-in.
- **Frontend.** The menu group "Escritório" exists with one item (`frontend/app/components/patterns/app-shell-navigation.ts:139-154`). `/api/auth/me` answers personas, but no office.

**No longer true in #11's own plan:**

| It says | On `main` |
|---|---|
| MongoDB has no transactions | Allowed, and every environment is a replica set (ADR-006) |
| A `WritableConductorGuard` reads a stored read-only state | None is stored. The state is derived on each request, and the base repository applies it |
| A `backend/src/conductors/` module resolves who is acting | `AccessContext.resolveActingOwner` does (`backend/src/access/access-context.ts:239-258`) |
| `Office` stores `journeyLimit` and `activeJourneyCount` | Both belong to SPEC-012: the subscription and `ownerCounters` |
| Collections carry `officeId` | Owned collections carry `ownerType` and `ownerId` (AR-11) |
| The membership lookup goes in `jwt.strategy.ts` | The access context already does it |
| Pages live in `frontend/app/office/`, the invitation in `/invitations/[token]` | Signed-in pages live in `frontend/app/(shell)/(authenticated)/`. A token travels in the fragment, not in the path (SECURITY.md, "Capability URLs") |
| History stores `actorUserId` beside a pseudonym | See "Authorship" in 3.2 |
| Jest, `docker compose` test commands, `docs/apps/`, `docs/architecture/` | Vitest on the host with Testcontainers (DV-17). Those paths do not exist |

### 3.2 Backend

**Where the code lives.**

- `backend/src/access/relationships/` holds the two facts that authorization reads, memberships and client links: schemas, repositories, one exported store service, and the two real sources. Living inside `access` adds no upward import and no cycle, and `npm run grant-admin`, which loads only `UsersModule` and `AccessModule`, reads the same sources.
- `backend/src/offices/` is a new feature module: the office, invitations, routes, e-mails, closure hook and personal-data providers. It never imports `subscriptions`. A light `OfficesCoreModule` holds the provisioner and the members source, and imports nothing that reaches `AuthModule`, because `AuthModule` → `AccessModule` → `SubscriptionsModule` → `OfficesCoreModule` is the import chain.

**Writes that give an account a relationship.** Creating the office, accepting a member invitation and accepting a client invitation each run in one transaction. Its first write is a new `UsersService` method that changes the account's document (`$inc relationshipChangeCount`), on the condition that it is active and not an admin. No match means no relationship. This is the marker #314 relies on. T2 also corrects the comment at `backend/src/access/grant-admin/grant-admin.ts:7-12`. Registering a pending client and ending anything carry no such condition.

**Member changes of one office take turns.** Adding, removing, leaving and closure also increment a counter on the office's document in the same transaction. Two people leaving at once then conflict, and the last one is refused (BR-011-11). A closed account never counts as a remaining member; a deactivated one as Q15 decides.

**Office provisioner.** In this order:

1. An office with this `subscriptionRef` exists: return it.
2. The account is a member of an office now: return that office and log a warning with ids. Q9 A makes this unreachable except for a second first checkout of the same buyer.
3. Otherwise create the office and the membership in one transaction. On a duplicate key, read again.

The port's comment says "already created or has an office" (`backend/src/subscriptions/ports/office-provisioner.ts:25-27`). T7 narrows it to "is a member of now": a buyer who left the office they created must not attach a new plan to their former colleagues' office. An account that cannot receive the office makes the call fail, and the existing retries run (Q17). A closed buyer is #320's.

**The office's name (Q1).** 1 to 80 characters, trimmed, with no line breaks and nothing a mail program would turn into a link (`://`, `www.`, or a word such as `site.com`; "S.A." is fine), because it is printed in e-mails to other people. With Q1 A:

- The name is a new optional field of the subscription record, set at the first checkout, and a new input of the provisioner port. The write that records the office on the subscription clears it, so it is kept in one place only. A checkout for an existing office never asks for it.
- The API checks the name **after** `OFFICE_CREATION_UNAVAILABLE`, and answers `OFFICE_NAME_REQUIRED` when it is missing. The plans page asks for the name only on that answer. So until T11 a person sees exactly what they see today.
- With Q1 B, the provisioner builds the name and none of this is needed.

**One payment customer per office.** A person can now leave an office and buy a plan for a new one. A first checkout therefore never uses a customer that already belongs to an office: the stored lookup skips subscriptions with an office, a customer found at the provider is refused if any office has it, and the key that avoids duplicates uses the subscription's reference, not the account. Otherwise two offices would share one billing history and payment method. The present unit test that expects the reuse is replaced. #320, which defines the payer, builds on this.

**First checkout (Q9).** `OfficePlanSource` gains `hasFirstCheckout(accountId)`: any stored first checkout of the buyer that is still pending, or a plan in effect with no office. A record whose creation never finished stops counting after 2 minutes, as `backend/src/subscriptions/domain/checkout-guard.ts:7-11` already decides. An expired checkout counts until its record is removed, by the provider's notice or by the daily job.

- Accepting a member invitation changes the account first and then asks.
- Starting a first checkout stores its record, then changes the account with the same condition, and then reads the memberships again, from the relationships store (the bound source answers "none" until T11). If either refuses, it removes the record before anything reaches the payment provider, and answers `FORBIDDEN` for an admin, as today, or `ALREADY_IN_OFFICE`.
- #314 asks it inside the grant's transaction, after writing the account, and refuses.

Whichever side is first, the other one sees it. The read runs outside the session, for the reason written in the overview (3.2, #314). T7 comes before #314, so T7 adds that exception to ADR-006.

**Closure hooks.** `AccountClosureHookRegistry`, beside the personal-data registry and with the same self-registration, replaces the fixed list. It refuses two hooks with the same name. The hook interface and the personal-data types move to `privacy/contracts/` (AR-53). #320 registers its hook the same way. The offices hook ends the account's memberships and links and can be repeated. When the office is left with no member, it also cancels its pending invitations (Q3).

**Lookup for #320.** `membershipsOfAccount(accountId)` answers every membership, ended ones included. A second method answers an office's other members whose account is not closed. The rows stay findable by account until the purge.

**Authorship (BR-011-07).** There is one membership row per person and office, with a random code made at the first join and kept if the person returns. Every record names its author by **membership id**, never by account. Screens show the account's name while the membership is active, and otherwise "usuário removido" and the code. The purge only clears the account id on that row, so nothing else is rewritten. SPEC-016 can use the same id in journeys. `ActorPseudonymService` stays as it is, unused by offices.

**Client links.** `userId` is set only by an acceptance. The real source answers only links that were accepted once: active, or ended with their date. One that was declined, or cancelled before acceptance, is never returned, so it neither blocks the admin grant nor opens anything in M5. A member may register their own e-mail or a colleague's: BR-011-13 lets a member have investor links. The typed name has 1 to 120 characters and never appears in an e-mail.

**Invitations.** One collection and one set of rules for both kinds.

- 32 random bytes, stored as a SHA-256 hash, valid for 7 days, used once (SC-06). One usable invitation per office, kind and address. Re-sending creates a new row and replaces the older one. Inviting an address that has a usable invitation, or a client still pending, is refused, and the screen offers to re-send.
- The link is `/convites#<token>`. Opening it changes nothing.
- **What authorizes the acceptance is the signed-in account's confirmed e-mail, equal to the invited one** (BR-011-10, BR-011-17). The token only shows which invitation the person opened. After signing in, `/convites` lists the account's pending invitations by that e-mail, so the token never enters `next`, a cookie or browser storage, and the person can finish on another device.
- The e-mail goes out after the transaction. Each attempt (time, outcome, sender's id) is kept on the invitation's row, which is the BR-008-33 record for every invitation. The delivery log is not used, even when the address has an account: it needs an account id, and one place for all means nothing depends on whether the person has one. The shared mail service already retries what is safe to retry (BR-008-32). If sending still fails, the member sees it and can re-send at once (Q11).
- The e-mail's text is the same with or without an account (BR-008-36), and starts with "Olá." (BR-008-44).

**Endpoints.** All need a session and a confirmed e-mail, except the preview. The office always comes from the caller's memberships (BR-002-11). Another office's id answers like a missing one (BR-002-12).

| Method and path | Who | Refusals beyond the common ones |
|---|---|---|
| `GET`, `PATCH /api/office` | member | rename: `OFFICE_READ_ONLY` (Q14) |
| `GET /api/office/members` | member: current members, and pending invitations with who sent them and when | |
| `DELETE /api/office/members/:id`, `POST /api/office/leave` | member, also when read-only | `OFFICE_LAST_MEMBER` |
| `POST /api/office/invitations`, `POST …/:id/resend`, `DELETE …/:id` | member, also when read-only | already a member of this office, or already invited; limits (Q11) |
| `GET`, `POST /api/office/clients` | member | already this office's client, pending included; `OFFICE_READ_ONLY`; limits |
| `POST /api/office/clients/:id/resend`, `DELETE …/:id` | member; pending clients only in M3 | `OFFICE_READ_ONLY` (Q4) |
| `POST /api/invitations/preview`, token in the body | public, throttled by origin | expired; not usable (one answer for unknown, used, cancelled and replaced) |
| `GET /api/invitations`, `POST …/:id/accept`, `POST …/:id/decline` | the invited account | already in an office; self-advised; admin (Q8); first checkout open (Q9) |
| `GET /api/client-links`, `POST …/:id/end` | the investor (Q6) | |

- The preview answers the kind, the office's name and the expiry, and never the invited address.
- Registering a client answers the same whether or not the person has an account, another office or an admin capability (BR-002-04).
- The client list reads name, e-mail and phone from the account only while the link is active. For a pending link it shows what the office typed; for an ended one, as Q16 decides.

### 3.3 Data and migrations

| Collection | Main fields | Unique indexes | Deleted when |
|---|---|---|---|
| `offices` | `ownerId` equal to its own id, `name`, `renames` (author and time, without the old name), `subscriptionRef`, change counter | `subscriptionRef` | Never (BR-010-16) |
| `officeMemberships` | owner, `userId` or null, `code`, `status`, `periods` (joined, ended, by whom, how) | `userId` while active (BR-011-04); owner + `userId`, only while `userId` is set, because many purged rows have none; owner + `code` | Never. The purge clears `userId` |
| `officeInvitations` | owner, kind, e-mail, `clientLinkId`, token hash, `invitedBy`, sent, expires, status, attempts, who ended it and when | token hash; owner + kind + e-mail while pending | 30 days after it stopped being usable (Q10) |
| `clientLinks` | owner, e-mail, typed name, `userId` or null, `status`, dates, who registered and ended it and on which side | owner + e-mail while pending or active | 30 days after it ended, only if never accepted (Q10); with the investor's account (BR-010-17) |

- All four are owned collections (`ownerType`, `ownerId`), with an isolation spec each. Looking an account up uses a single-field index on `userId`, which AR-11 does not restrict.
- A daily job deletes both and logs counts only (SC-28). It computes the date from the typed setting on each run, so a shorter period set by the lawyer also reaches the older rows.
- The methods that do not take the owner from a writable context are few, named for their case and listed in ARCHITECTURE §4 (AR-12): member management in a read-only office, creation by a first payment, acceptance and decline by a confirmed e-mail, ending by the investor, closure, purge, and the reads by account.
- **Migrations:** T2, T4 and T5 each add one that only creates indexes (expand, no `contract` flag), with the next free number at the time. #169 also takes one. Undo by redeploying the previous release, which ignores the new collections.
- `users.relationshipChangeCount` and the office name on the subscription are optional and need no migration.

### 3.4 Frontend

| Screen | Where | Task |
|---|---|---|
| Office name before the first checkout (Q1) | dialog on `/plans` | T8 |
| Office: name, plan summary, leave | `/office` | T8 |
| Team: members, pending invitations, invite, remove | `/office/members`, menu "Equipe" | T8 |
| Invitation: signed out, right account, wrong account, unconfirmed e-mail, admin, already in an office, expired, not usable, accepted, declined | `/convites`, outside the shell | T9 |
| Clients: list, register, re-send, cancel | `/office/clients`, menu "Investidores" | T10 |
| Escritórios que me atendem | card on `/profile` | T10 |

- **Frames (DS-30):** none is approved. This session draws them once Q1 and Q4 to Q8 are answered, with Q14 and Q16, because the answers change the screens: phone and desktop, with loading, empty, error and read-only states, choices side by side, and the two e-mails with their texts. The owner approves them on #11. The menu labels are the ones DESIGN.md already records (`docs/guidelines/DESIGN.md:249`).
- The pages use the existing patterns (`DataTable`, `StatusBadge`, `ConfirmDialog`, `EmptyState`, `Pager`) and the data access of `/office/plan`. No new library.
- The card on `/profile` appears only when the account has a link, so nobody sees it before T11.
- The page of the invitation gets the protections of the unsubscribe page: no referrer, no index, and the Sentry scrubber (`frontend/next.config.ts:50-58`, `frontend/lib/sentry-scrubber.ts:11-12`).
- Sign-in and sign-up receive `next=/convites`, with no token. No change to `safeNextPath`.

### 3.5 Security and privacy

- **While closed.** Until T11 no account has a membership or a link, so every office route refuses, no invitation can exist, and the menu items and the profile card show for nobody. Each PR is harmless once live.
- **BR-002-21** holds in both directions through the account's document. **BR-002-04** through answers and e-mails that never depend on what the platform knows about the person.
- **Purge and export.** The providers claim the three collections with personal data. The purge deletes the person's client links, and also the pending ones and the invitations addressed to their e-mail, which it reads before the account's address is erased (as `backend/src/auth/auth.personal-data.ts:39-46` does). The export has the person's own memberships, links and pending invitations, and nothing of the office's clients (BR-010-10).
- **Inventory** rows in SECURITY.md §9 and draft policy topics go in the PR that adds each field (SC-25, Q12).
- **Limits** (Q11) are counted from the invitation rows inside the transaction that takes the office's turn, so parallel requests cannot pass them.
- Every backend task touches authorization, a public endpoint or payments, so every one gets the security pass (SC-33). So do T9 and T11.

### 3.6 Tests

- **Isolation** (blocking gate): one spec per collection, two offices sharing one investor.
- **Integration, on real MongoDB:** the same payment event twice at once gives one office; two last members leaving at once leave one; acceptance against `isAdmin` being set, both orders; acceptance against a first checkout, both orders; acceptance against closure; a declined and a cancelled client absent from the real source; the same invitation accepted twice at once; the daily limit in parallel; a removed member refused on the next request with the **real** source and a live session; the hook repeated; purge and export, with **two** purged members of one office; two offices bought by the same person, one after the other, with separate customers and billing histories.
- **Unit:** the state of an invitation and of a client, and the member rules, are pure functions in `offices/domain/`, under the 100% branch gate (TS-24). Expiry uses the injected clock.
- **Structural:** the pinned lists of personal-data providers, the names of the registered closure hooks, and that `OfficesCoreModule` does not reach `AuthModule`.
- **E2E while closed:** the E2E stack, which already replaces providers (`backend/test/e2e-stack/main.ts:39-48`), also binds the real sources and provisioner, and the seed adds offices. T8 corrects the notes that say no office may exist there (`frontend/e2e/support/routes.ts:115-118`, TESTING §6). T11 removes the replacement.

## 4. Tasks

| Done | Task | Issue | What it delivers | Rules | Depends on | Level | PR |
|---|---|---|---|---|---|---|---|
| [ ] | T1 | #11 | Closure-hook registry with self-registration, and `privacy/contracts/`. No change in behaviour. Updates `backend/README.md`, `docs/runbooks/account-purge.md` and ARCHITECTURE §13, which name the fixed list | BR-010-14, AR-53 | None | Standard | |
| [ ] | T2 | #11 | Offices and memberships: models, store, account marker, real membership source (not bound), lookup for #320, closure hook, export and purge, `GET /api/office` and `GET /api/office/members`, members and account-offices sources (not bound). Updates `docs/runbooks/account-purge.md` again | BR-011-01, 04, 05, 07; BR-002-21; BR-010-16; BR-012-20 | T1, Q2, Q3; #169's backend code PR | Deep | |
| [ ] | T3 | #11 | Rename, remove and leave | BR-011-03, 11 to 13, 38 | T2, Q14, Q15 | Deep | |
| [ ] | T4 | #11 | Invitation rules; member invitations and their e-mail: send, re-send, cancel, preview, list, accept; limits; the daily deletion | BR-011-08 to 10, 14, 38; BR-008-08, 33 | T3, Q3, Q8, Q10, Q11, Q12; the e-mail's frame | Deep | |
| [ ] | T5 | #11 | Clients, the office's side: model, register, list, re-send, cancel, the e-mail; export, purge and the daily deletion for them | BR-011-15, 16, 20 to 22, 35, 38; BR-002-04; BR-010-17; BR-008-36 | T4, Q4, Q5, Q10, Q12, Q16; the e-mail's frame | Deep | |
| [ ] | T6 | #11 | Clients, the person's side: accept, decline, the investor's offices and leaving; real client-link source (not bound); its part of the closure hook | BR-011-16 to 19, 27, 35, 36; BR-002-07, 21 | T5, Q3, Q4, Q6 | Deep | |
| [ ] | T7 | #11 | First payment: provisioner (not bound), the office's name, one customer per office, `hasFirstCheckout`, and the turn-taking with admin and memberships. Updates ARCHITECTURE §13 and ADR-005 (the provisioner's contract, one customer per office) and ADR-006 | BR-011-02, 03; BR-002-04, 21; BR-012-06, 07 | T4, Q1, Q9, Q17 | Deep | |
| [ ] | T8 | #11 | Screens: name before checkout, `/office`, `/office/members`, menu. E2E stack with the real sources, and the office, member and client part of the reference workload | BR-011-03, 08 to 14; BR-003-08 | T6, T7, frames; #169's frontend PR | Standard | |
| [ ] | T9 | #11 | Screen: `/convites`, for both kinds | BR-011-10, 17, 18, 27; BR-010-01 | T8, frames, Q13 | Standard | |
| [ ] | T10 | #11 | Screens: `/office/clients` and "Escritórios que me atendem" | BR-011-20, 21, 22, 35, 36 | T9, frames, Q7 | Standard | |
| [ ] | T11 | #11 | **Opening PR:** binds the two access sources, the provisioner and the members and account-offices sources; removes the E2E replacement; corrects the texts that say offices are closed: `docs/runbooks/stripe-billing.md`, SECURITY.md SC-22, ARCHITECTURE.md §4 and §13, `frontend/README.md`, and the comments in the ports | BR-011-02, 12; BR-002-14, 15; SC-30 | T1 to T10; #314 merged; #320 live; #269 and #268 done (with Q12's text) | Deep | |

**Models on Claude Code:** the cheapest that meets each level. The owner approves this table with the plan (DV-40).

| Level | Used for | Model and effort | Cost reason |
|---|---|---|---|
| Light | Searches, formatting, running the checks, commit messages | Haiku, low | The cheapest model. These steps follow fixed commands |
| Standard | T1, T8, T9, T10, and the code pass of every PR | Sonnet, medium | Known patterns, with the behaviour fixed by the API, the frames and written rules |
| Deep | T2 to T7, T11, the security passes, and this session's orchestration and frames | Opus, high | The cheapest model that meets Deep. Races between transactions, isolation and payments are hard to reproduce and costly to get wrong |

**Order:**

1. T1 starts at once, but not while the #169 PR that edits `backend/src/users/users.personal-data.ts` is open: T1 changes an import there. The owner's answers come before T2, and the frames are drawn meanwhile.
2. T2 waits for #169's backend PR, because both edit `users.service.ts` and `user.schema.ts`. Then T3 to T7, one after another. T7 does not need T5 or T6, so it can go before them if the client questions take longer.
3. #320 can start after T2. #314 can start after T6 and T7, when all the relationship writes and `hasFirstCheckout` are on `main`.
4. T8 after #169's frontend PR. Then T9 and T10 in sequence: both edit `frontend/messages/pt-BR.json` and `frontend/e2e/support/routes.ts`.
5. T11 last.

## 5. Rollout

| Task, or the owner's issue | Migration | Can it be undone? | Backup first? | Owner's steps | New settings and their default |
|---|---|---|---|---|---|
| T1 | None | Yes, redeploy | No | None | None |
| T2 | Indexes, expand | Yes, redeploy | No | None | None |
| T3 | None | Yes, redeploy | No | None | None |
| T4 | Indexes, expand | Yes, redeploy | No | Approve the frames and texts on #11, for T4, T5 and T8 to T10 | Invitations per office in 24 h (50); days kept after an invitation ends (30) |
| T5 | Indexes, expand | Yes, redeploy | No | None | None |
| T6 | None | Yes, redeploy | No | None | None |
| T7 to T10 | None | Yes, redeploy | No | None | None |
| T11 | None | Only until the first office is paid for. After that, going back would take paying members' access away, so problems are fixed forward | No | The steps below | None |

**Before T11, the owner:** publishes the policy (#269, with Q12's text) and sets up Google Cloud (#268); goes through the setup list of `docs/runbooks/stripe-billing.md`, since T11 is what allows the first real payment.

**How we know it works in production:** after T1 to T10, the usual health check, and a first checkout is still refused. After T11: a first checkout creates an office with its name; a second account accepts a member invitation; a third accepts a client invitation; the removed second account is refused on its next request. The first plan can be cancelled within 7 days for a full refund (BR-012-29).

## 6. Rule coverage

"Waits" means that the task does not tick that part.

| Rule or criterion | Task | Proven by |
|---|---|---|
| BR-011-01 | T2, T5 | Isolation specs. Waits: profiles and analyses (M4), journeys (M5) |
| BR-011-02, BR-012-07 | T7, T11 | Integration: activation, the same event twice, two checkouts of one buyer |
| BR-011-03 | T3, T7, T8 | API and component specs |
| BR-011-04 | T2, T4 | Unique index; integration with two acceptances at once |
| BR-011-05 | T2 to T6 | API specs with a second member. Waits: profiles, analyses, journeys |
| BR-011-06 | Done | SPEC-012. T11's check reads the plan through the real membership |
| BR-011-07 | T2, T3, T4 | API spec: name while active, code afterwards. Waits: journey history (M5) |
| BR-011-08, 09 | T4 | API specs with the clock; e-mail spec |
| BR-011-10 | T4, T9 | API and E2E. The self-advised refusal is there and unit-tested; it takes effect with M5 |
| BR-011-11 | T3 | Integration: two last members at once |
| BR-011-12 | T3, T11 | Integration with the real source and a live session |
| BR-011-13 | T3 | API spec: searcher features stay; the clients stay with the office. Waits: profiles, analyses, journeys |
| BR-011-14 | T4, T8 | API and component specs |
| BR-011-15, 16, 19 | T5, T6 | API and isolation specs |
| BR-011-17 | T6, T9 | API and E2E. Waits: profiles for pending clients (M4) |
| BR-011-18 | T6, T9 | E2E: the same account keeps its favorites and gains the investor persona |
| BR-011-20 | T5, T6, T10 | Isolation spec on the exact fields. Waits: profiles, analyses, journeys |
| BR-011-21 | T5, T10 | API and component specs: status and expired invitation. Waits: profiles (M4), journeys (M5) |
| BR-011-22 | T5 | API spec |
| BR-011-35 | T5, T6, T10 | API specs with the clock, as Q5 decides |
| BR-011-27 | T6, T9 | If Q6 is A or B: API and E2E. Otherwise M5 |
| BR-011-36 | T6, T10 | If Q6 is A: API and E2E. If B, only the list; the rest M5 |
| BR-011-38 | T3 to T6 | API specs on a read-only office. Waits: profiles, analyses, journeys, documents |
| BR-011-23 to 26, 28 to 34, 37 | Not here | M5, with SPEC-016. An e-mail whose link ended can be registered again (the start of BR-011-28), but the rule is ticked in M5 |
| BR-002-04 | T5, T7 | Isolation: the same answer and e-mail in every case; two offices of one buyer never share a customer |
| BR-002-07 | T6 | The source answers links that ended after an acceptance, with their date, and no others. Waits: journeys (M5) |
| BR-002-21 | T4, T6, T7 | Integration, both orders; the grant's side in #314 |
| BR-010-01 | T9 | E2E: sign-up from an invitation asks for the terms |
| BR-010-16, 17 | T2, T4, T5, T6 | Purge specs. Waits: journeys (M5) |
| BR-012-20 (who is told) | T2, T11 | Integration: active members only |
| Criterion 1, office after payment, rename | T3, T7, T11 | Integration; production check |
| Criterion 2, member with no account | T4, T9 | E2E. Waits: journeys |
| Criterion 3, "usuário removido" | T3 | API spec. Waits: journeys |
| Criterion 4, wrong or unconfirmed e-mail; 5, day 8 and re-send; 6, office X then Y | T4, T9 | API specs |
| Criterion 7, removed with an open session | T3 | Integration. Waits: profiles, analyses, journeys |
| Criterion 8, B's journey stays | Not here | M5 |
| Criterion 9, last member | T3 | Integration |
| Criteria 10, 11, 13, 14 and 15, registering, accepting, expiry, duplicates | T5, T6 | API and isolation specs |
| Criterion 12, client with no account | T6, T9 | E2E. Waits: the profile (M4) |
| Criterion 16, two offices, one investor | T5, T6 | Isolation, for clients. Waits: profiles, journeys |
| Criterion 17, client list | T5, T10 | Status only. Waits: profiles, journeys |
| Criteria 18, 20, 22, 23, 24 and 26 | Not here | M5 |
| Criterion 19, ending from the investor's side, declining | T6 | The link and the decline, as Q6 decides. Waits: journeys, profiles |
| Criterion 21, ending a pending link from the office | T5 | API spec |
| Criterion 25, read-only office | T3 to T6 | API specs. Waits: profiles, journeys |

## 7. Decision log

| Date | Decision | Alternatives considered | Who |
|---|---|---|---|
| 2026-12-26 | Memberships and client links live inside `access`; the rest is a feature module `offices` | A feature module imported by `access` (an upward import, forbidden); a new Platform module (a cycle); registering the sources at run time (`grant-admin` would not see them) | This session; approved with this plan |
| 2026-12-26 | One invitation collection for members and clients | One for each, with the same rules written twice | This session; approved with this plan |
| 2026-12-26 | The confirmed e-mail authorizes an acceptance, and the token only identifies the invitation | Carry the token through sign-in, in a cookie or in `next` | This session; approved with this plan |
| 2026-12-26 | Records name their author by membership id | Account ids beside a code, rewritten at the purge | This session; approved with this plan, after Q2 |
| 2026-12-26 | Each record keeps its own authors and dates; there is no separate history of the office | An append-only log, which no screen of SPEC-011 shows. Journeys get theirs in SPEC-016 (BR-002-17) | This session; approved with this plan |
| 2026-12-26 | One payment customer per office, never reused by the same person's next office | Keep one per person, which would mix the billing of two offices | This session, after the plan review; approved with this plan |
| 2026-12-26 | A daily job deletes old invitations, as SC-28 says | An index that expires rows by itself, whose date would not follow a changed setting | This session, after the second plan review; approved with this plan |
| 2026-12-26 | Only a client link that was accepted once reaches the access rules | Answering every ended link, which would treat someone who declined as a former client | This session, after the second plan review; approved with this plan |

## 8. Others

- **Risks:**
  - The code of T2 to T7 stays closed until T11. The E2E stack with the real sources, from T8, is what shows the flows working together before T11.
  - Someone could use invitations to bother a person. The limits (Q11) and declining (Q6) reduce it, and an office can still register again an address that declined.
- **Follow-ups filed:** None.
- **Notes:**
  - An answer in section 2 that changes a rule also changes the wiki (DV-21), before the task it blocks.
  - #314 needs from here: the account marker (T2), the relationship writes (T4 to T7) and `hasFirstCheckout` (T7). #320 needs: the hook registry (T1), the lookup and the offices hook (T2). It is told about the customer rule of T7.
