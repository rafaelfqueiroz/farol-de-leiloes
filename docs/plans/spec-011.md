# Plan: SPEC-011 — Advisor Offices, Members & Clients (the M3 part)

| | |
|---|---|
| **Scope** | #11, task T1 of the milestone overview |
| **Spec** | [SPEC-011](https://github.com/rafaelfqueiroz/farol-de-leiloes/wiki/SPEC-011-Offices-Members-Clients) |
| **Milestone overview** | [m3.md](m3.md) |
| **Earlier plans** | None |
| **Status** | In progress |
| **Checked against** | `main` at `6e9763bb` and the wiki at `3720c57`, 2026-12-26 |

Task numbers here (T1 to T18) are this plan's own. The overview's tasks are named by their issue: #169, #314, #320.

## 1. Goal and scope

Once this is live, a person who pays for a first advisor plan gets an office and is its owner. They invite colleagues by e-mail, and any member registers clients, who join only if they accept. Today a first checkout is refused, because nothing can create an office (`backend/src/subscriptions/subscriptions-billing.service.ts:754`).

- **In:** offices, the two roles (owner and member) and passing the ownership, members and their invitations, the plan pages and routes of SPEC-012 becoming the owner's, clients and their invitations, the person's own list of offices, what an account closure does to all of these, and the PR that opens offices.
- **Out:**
  - BR-011-23 to 26, 28 to 34 and 37: M5, with SPEC-016. BR-011-27 and BR-011-36 come now (Q6).
  - The parts that need investor profiles (M4), analyses (M4) or journeys (M5). Section 6 names the part of each rule that waits.
  - What a closure does to the paid plan: #320. The admin grant's side of BR-002-21: #314.
- **Depends on:** #1, #2, #8, #12 (Done). #169's own T1 ([its plan](issue-169.md)), one PR that removes the legacy fields from the code, for T2, T5 and T14: merged on 2026-12-26 (#373). For T18 only: #269 and #268 done, #314 merged, #320 live.
- **Candidates:** None.

## 2. Questions for the owner

All answered on 2026-12-26. The options not chosen are in the decision log or in this file's history.

| # | Question | Options | Blocks | Answer |
|---|---|---|---|---|
| Q1 | Where does the office's name come from? The payment's confirmation creates the office and carries no name | Ask before the payment; or name it after the buyer | T12, T14 | **A**, ask before the payment. Owner, 2026-12-26 |
| Q2 | Is the code that replaces the name of someone who left one per office or one per journey? | One per office; or one per journey | T2 | **A**, one per person in each office. Owner, 2026-12-26 |
| Q3 | The only member closes their account. What happens to the office's records? | They stay; or client links also end | T4, T8, T11 | **A**. Records and links with accepted clients stay, pending invitations are cancelled. Owner, 2026-12-26 |
| Q4 | A read-only office and the client invitations already sent | Office blocked, person free; or both blocked; or office may cancel | T10, T11 | **B**. The office cannot re-send or cancel, and the person cannot accept until the office pays. Owner, 2026-12-26. Declining: Q18, no |
| Q5 | What does a cancelled client invitation leave in the list? | "Ended", in one action; or still pending | T10, T17 | **A**, the client becomes "ended". Owner, 2026-12-26 |
| Q6 | Do declining (BR-011-27) and the investor leaving (BR-011-36) come now? | Both now; or only declining; or M5 | T11, T16, T17 | **A**, both now. Owner, 2026-12-26 |
| Q7 | What does an accepted investor see until M7? | A card on the profile; or nothing | T17 | **A**, "Escritórios que me atendem". Owner, 2026-12-26 |
| Q8 | What happens when an admin is invited? | The page explains it; or the office is told | T9 | **A**, the office is told nothing. Owner, 2026-12-26 |
| Q9 | An account with a first checkout open: can it become an admin or join an office? | No; or yes, with an automatic refund | T12, #314 | **A**, neither, until the payment is confirmed or the checkout is gone. Owner, 2026-12-26 |
| Q10 | How long do we keep an invitation, and a client who never accepted, after it ends? | 30 days; or longer | T8, T10 | **7 days**, as a setting: "7 days after it ends. 30 is too much." Owner, 2026-12-26. See Q24 (a) |
| Q11 | Limits on sending invitations | 50 a day per office; or other numbers | T8 | **20 a day per office.** Owner, 2026-12-26. See Q24 (b) and (c) |
| Q12 | Do the privacy texts for offices go out with #269? | One publication; or two | T8, T10, T18 | **A**, one publication. Owner, 2026-12-26 |
| Q13 | How is the acceptance of the terms recorded for an invited person? | By the real sign-up method; or as "invitation" | T16 | **A**, the real method. Owner, 2026-12-26 |
| Q14 | Can a read-only office be renamed? | No; or yes | T3 | **A**, no. Owner, 2026-12-26 |
| Q15 | Can the owner leave when only a deactivated colleague remains? | Reworded by the owner with the two roles | T4 | **No.** The owner hands the office over before leaving, and only to a member whose account is active. Owner, 2026-12-26 |
| Q16 | What does the office see after a client leaves? | What it typed; or the account's name and e-mail | T10 | **The account's name only.** "E-mail and phone are no longer shown, either masked or invisible." Owner, 2026-12-26 |
| Q17 | The buyer's account is deactivated before the first payment is confirmed, so the office cannot be created | Wait and keep charging; or an automatic refund | T13 | **B.** "Option B, automatic refund. The admin should be informed about the refund." Owner, 2026-12-26. How: Q25 |
| Q18 | Can an invited client decline while the office is read-only? | Yes; or no | T11, T16 | **No.** Nothing can be done with the invitation until the office pays. Its 7 days keep running. Owner, 2026-12-26 |
| Q19 | Who pays after the ownership passes? | The new owner's card; or the old card until it is changed | T6, T15 | **A.** The old owner's card is removed and the renewal stops. The plan stays until the end of the paid period, and the new owner adds a card to continue. Owner, 2026-12-26 |
| Q20 | How does the new owner take over? | At once; or after accepting | T4, T14 | **B, they must accept first.** The request is valid for 7 days, the owner can cancel it, and there is one at a time. Owner, 2026-12-26 |
| Q21 | The owner is deactivated or disappears | A command; or the oldest member; or nothing | T7 | **A.** The platform's owner passes the office to another active member with a command and a runbook, after support confirms the request. How support treats each request, also when the owner's account is active, is decided when it comes: "For now, only transferring the office ownership is enough." Owner, 2026-12-26 |
| Q22 | A deactivated owner asks support to delete the account, and the office has other members | Refused until passed on; or the oldest member becomes the owner | T4, T7 | **A**, refused until the ownership is passed with the command of Q21. If no other member is active, the closure goes on. Owner, 2026-12-26 |
| Q23 | What do members learn when a payment fails? | Only once the plan has lapsed; or everything | T5, T15 | **A.** A failed charge is told only to the owner. After the lapse, members see a banner: until when the office works and who the owner is, with no plan or price. Owner, 2026-12-26 |
| Q24 | Readings of the answers above | Right; or wrong | T3, T8, T10 | **Right:** (a) a client who never answered stays until a member cancels (BR-011-35), and the 7 days of Q10 count from the end; (b) the 20 a day count members, clients and re-sends, in any 24 hours; (d) only the owner re-sends or cancels a member invitation; (e) a member who is not the owner can leave at any time; (f) a client who never accepted is listed, once ended, only by the name the office typed; (g) an owner who is alone cannot leave, only cancel the plan or close the account. **Changed:** (c) one office can send to the same address **once in 24 hours**, re-sends included; an e-mail that failed to go out does not count. Owner, 2026-12-26 |
| Q25 | How is the admin told of the refund of Q17? | E-mail and record; or only the record; or also a warning | T13, T15 | **"Record and warn on deactivation, no email."** Owner, 2026-12-26 |
| Q26 | Buy, pass the office on and close the account, all within the first 7 days: is the full refund still due, which ends the plan? | Yes; or no | T14, #320 | **A, yes.** The new owner is told, and can subscribe again. Owner, 2026-12-26 |
| Q27 | Does the e-mail that asks a colleague to take over the office have a limit? | The same as invitations; or none | T4 | **A.** Once in 24 hours to the same colleague. It does not count for the office's 20 a day. Owner, 2026-12-26 |
| Q28 | May this PR also correct the points of the overview that no longer fit? | Yes; or in a PR of its own | None | **A, yes.** Owner, 2026-12-26 |
| Q29 | Who publishes the office's public portfolio page (SPEC-027, F3)? | Only the owner; or any member | None in M3 | **A, only the owner.** Owner, 2026-12-26 |

**The two roles**, decided by the owner on 2026-12-26. They replace D-09 and "every member is equal":

1. Only the owner invites and removes members, changes or cancels the plan, and renames the office.
2. Any member registers clients, and sends, re-sends and cancels client invitations.
3. There is exactly one owner: the person who bought the plan. The owner can pass the ownership to another member, who must accept it (Q20). The owner then becomes a plain member.
4. "Pass first; the owner cannot close its account without handing-over, unless he is the only office member." An owner with other members cannot leave the office first either.
5. Only the owner sees the plan page: plan, next charge and billing history.

The texts of the screens and of the e-mails come with the frames (3.4), not here.

## 3. Implementation details

### 3.1 Current state

- **Access seams.** `MEMBERSHIP_SOURCE` and `CLIENT_LINK_SOURCE` answer "none" and may be bound only in `backend/src/access/access.module.ts:57-58`. They are read on every request (`backend/src/access/access-context.ts:297-304`), so a removed member is refused on the next one. A membership carries only `officeId`, so there is no place for a role yet (`backend/src/access/sources/membership.source.ts:14-21`).
- **The plan belongs to every member today.** All eight routes of `/api/office/subscription` go through one check, `officeOf` (`backend/src/subscriptions/subscriptions-billing.service.ts:723-728`). The failed-payment e-mail goes to all members (`backend/src/subscriptions/payment-failed-email.notifier.ts:24-44`), and its footer says so (`backend/src/email/email-text.ts:139-149`). The menu, `/plans` and the banner show the plan to every advisor, and all read the same route (`frontend/app/components/plans/BillingBanner.tsx:46-71`).
- **Nothing can refuse a closure** except the last-admin rule, which is written inside the closing transaction (`backend/src/users/users.service.ts:1319-1352`). The admin's closure has its own transaction (`backend/src/admin-accounts/account-status.service.ts:189-220`). Hooks run only afterwards.
- **Import direction.** `access` is a Platform module, and a Platform module may not import a feature (`backend/eslint-rules/module-layers.mjs`). A new Platform module that uses the scoped repositories would import `access` back, a new cycle, which `backend/test/structural/module-layers.spec.ts` refuses.
- **Read-only offices.** `OwnerScopedRepository` refuses their writes (`backend/src/access/owner-scoped.repository.ts:139`, `:242-259`), with no exception. An existing precedent of a named exception is `releaseByJob` (`backend/src/access/owner-counter.repository.ts:175`).
- **First payment.** The subscription becomes active first, and then the office is requested, outside any transaction (`backend/src/subscriptions/subscriptions.service.ts:539-576`). If that fails, the provider's webhook and the daily reconcile job try again, with no limit and no refund. Nothing reads the buyer's account at that point.
- **Payment customer.** A first checkout reuses the provider's customer of any earlier subscription of the buyer, even one that belongs to an office (`backend/src/subscriptions/subscriptions-billing.service.ts:776-800`), and the billing history and the payment page are read by customer.
- **Closure.** The hook list is fixed and empty (`backend/src/privacy/rights/privacy-rights.module.ts:68`), and `privacy` is a Platform module. Personal-data providers already register themselves through a module that imports nothing (`backend/src/privacy/registry/personal-data-registry.module.ts:4-13`).
- **E-mail.** The always-on event `ADVISOR_INVITATION` exists (`backend/src/notifications/domain/notification-events.ts:50`), with no e-mail type (`backend/src/email/domain/mail-type.ts:5-14`), template or sender. The delivery log needs an account (`backend/src/reminders/schemas/notification-log.schema.ts:44-50`), and an invited person may have none.
- **Return after sign-in.** `safeNextPath` refuses a `#` (`frontend/lib/safe-redirect.ts:12`), so a token in the link's fragment does not survive a sign-in.
- **Frontend.** The menu group "Escritório" exists with one item (`frontend/app/components/patterns/app-shell-navigation.ts:138-153`). `/api/auth/me` answers personas, but no office.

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
| Every member has the same role | The owner decided two roles on 2026-12-26 |
| History stores `actorUserId` beside a pseudonym | See "Authorship" in 3.2 |
| Jest, `docker compose` test commands, `docs/apps/`, `docs/architecture/` | Vitest on the host with Testcontainers (DV-17). Those paths do not exist |

### 3.2 Backend

**Where the code lives.**

- `backend/src/access/relationships/` holds the two facts that authorization reads, memberships and client links: schemas, repositories, one exported store service, and the two real sources. Living inside `access` adds no upward import and no cycle, and `npm run grant-admin`, which loads only `UsersModule` and `AccessModule`, reads the same sources.
- `backend/src/offices/` is a new feature module: the office, invitations, routes, e-mails, closure hook and personal-data providers. It never imports `subscriptions`. A light `OfficesCoreModule` holds the provisioner and the members source, and imports nothing that reaches `AuthModule`, because `AuthModule` → `AccessModule` → `SubscriptionsModule` → `OfficesCoreModule` is the import chain.

**Roles.** The role is a field of the membership row, `owner` or `member`. The membership source returns it, and the access context keeps it beside `readOnly`. One new method of the context, `requireOfficeOwner()`, answers `OFFICE_OWNER_REQUIRED` (403) to a member, and every owner-only route uses it, except the plan's, which use `resolveOwnedOffice()`: the same check, for a request that may name the office. As everything in the context, the role is read on each request, so a former owner loses the rights on the next one. Reading and changing clients asks only for a membership.

**Passing the ownership (Q20).** The owner asks, and the other member accepts. All of it works in a read-only office.

- **The request.** The office holds at most one: to which membership, by whom, and until when (7 days, from the rule: a constant, not a setting). The receiving member's account must be active (Q15). They get an e-mail, and see the request on the office's page. A second request to the same colleague within 24 hours of the last e-mail is refused, and the screen says from when it works (Q27). An e-mail that surely did not go out does not count; one whose outcome is unknown, as after a lost answer, does. Nothing changes until they accept: the owner stays the owner, and can cancel the request and ask somebody else. The member can decline. The request falls when either of them leaves the office or the owner changes. The owner sees the answer on the office's page; there is no e-mail for it.
- **Accepting.** One transaction: it takes the office's turn, and checks that the request is still the same and not expired; it changes the receiving account's document, on the condition that the account is active and not an admin; it sets the old owner's role to `member`, then the other row's to `owner`; and it adds the change to the office (from, to, by, when).
- A unique index allows one active owner per office. After the commit the plan side runs (Q19): `offices` cannot call `subscriptions`, so `OfficesCoreModule` offers a small port for a change of owner, and `SubscriptionsModule` registers the release there at start. That module already has the payment port, and commands load it through `AccessModule`. Member and client invitations already sent stay valid.
- **The operator's command (Q21, T7)** makes the change with the same transaction and no request, also for an office with no owner, and records that an operator did it. The command shows whether the present owner's account is active, and does not refuse for it: support decides each case (Q21). It shows a code of what it found, and changes nothing without it. It runs the plan side at once, like the screen, and prints whether it finished. If it did not, the operator runs it again, and the repair of every 10 minutes repeats it anyway.

**The owner cannot close the account first (rule 4).** A second small registry, `AccountClosureGuardRegistry`, lets a feature refuse a closure. The guards run inside **both** closing transactions, the holder's and the admin's (Q22), after the write on the account, and are told which of the two it is. The offices guard takes the office's turn and refuses when the account is the owner and another member remains: `ACCOUNT_OWNS_OFFICE_WITH_MEMBERS` to the holder, `ACCOUNT_OWNS_OFFICE_WITH_ACTIVE_MEMBER` to the admin. `OFFICE_HANDOVER_REQUIRED` stays the answer to leaving: each of the three has its own text, because what to do differs.

- The owner does not depend on somebody accepting: they can always remove the other members, and are then the only member. That is also the way when every colleague is deactivated.
- The admin's closure goes on when every colleague is deactivated (Q22). It is the only way an office can have members and no owner, and while it lasts none of them can sign in.
- Accepting a member invitation also takes the office's turn, and then refuses if the owner's account is closed. So a closure and an acceptance at the same time cannot leave an office with members and no owner.
- The purge never runs guards: a closed account is never brought back.
- Deleting an account must work without accepting a new policy version (BR-010-05). So the routes a closure can depend on, the members list, removing a member and asking to pass the ownership, get `@AllowWithoutTerms()`, and so do cancelling the request and what the team page reads. On the screen, `/office/members` joins the pages that the terms dialog does not cover (`frontend/app/components/account/AccountConsentGate.tsx:11-18`).

**The plan becomes the owner's (rules 1 and 5).** `AccessContext.resolveOwnedOffice()` replaces `officeOf` and asks for the owner, which covers all eight routes and a new checkout after a lapse. The checkout status stays with its buyer.

- **Members' notice.** `GET /api/office` answers the caller's role, the owner's name, and whether the plan has lapsed and when the office becomes read-only. The access context has these two facts from `OfficePlanState` (`backend/src/access/sources/office-plan.source.ts`). It carries no plan, price or date of charge. The banner reads this for members (Q23).
- **E-mail.** `OFFICE_MEMBERS_SOURCE` returns each contact's role. The failed-payment e-mail goes to the owner (Q23), and its footer is corrected.
- **The payer (Q19).** The subscription gains `payerAccountId`: the buyer, until the ownership passes. Then the platform **releases the payer**:
  1. It stops the renewal at the end of the paid period, and drops a scheduled downgrade and the unpaid invoice of an upgrade. It never takes the refund path of a cancellation, also inside the first 7 days (`backend/src/subscriptions/domain/cancellation.ts:29-32`). A plan already cancelling stays so.
  2. It expires a checkout the old owner left open.
  3. It removes from the customer at the provider every payment method, whatever its date (until this has finished, the new owner cannot add one), and puts the new owner's name and e-mail there, so receipts stop going to the old owner.
  4. Last, it clears `payerAccountId`.

  The change of owner writes in its own transaction that this is owed, as a mark on each subscription of the office, and step 4 also removes the mark. The release is tried again every 10 minutes, and in the daily reconcile job, only while the mark is there. Once it is gone, neither touches the plan again, so they cannot remove the new owner's card. One thing writes the mark again: a request of the former owner that reached the provider after the change, before the new owner became the payer. The same release then undoes it.
- **While the release is not finished**, the old card may still be there. So undoing the cancellation, changing the plan, a new checkout and the provider's page of the payment method first finish the release, and refuse if it fails. Nothing is charged to the old card, and nobody is stored as payer, before `payerAccountId` is cleared.
- **The new card.** No provider event is needed. Once the release is finished, the platform asks the provider whether the customer has a payment method when the new owner undoes the cancellation or changes the plan. If it does, it is the new owner's, because the old ones were removed: the new owner is stored as the payer. If not, the answer is `PAYMENT_METHOD_REQUIRED`, and the screen opens the provider's page to add one.
- **Past due or lapsed.** A charge that already failed stays due: the new owner adds a card and pays it there, or the provider ends the plan as usual. For a lapsed plan only steps 2 to 4 apply, and a new checkout asks for a card as always.
- The payment port gains three operations: read, and remove, a customer's payment methods, and change the customer (name, e-mail, account and default method); a fourth one clears the default method of the subscription. The provider's documentation does not say whether a refund still reaches a removed card: the runbook lists it to confirm in test mode.
- #320 uses `payerAccountId` as its payer, and the subscription's `buyerUserId` for a former owner inside the 7 days (Q26).

**Writes that give an account a relationship.** Creating the office, accepting a member invitation, receiving the ownership and accepting a client invitation each run in one transaction. Its first write is a new `UsersService` method that changes the account's document (`$inc relationshipChangeCount`), on the condition that it is active and not an admin. No match means no relationship. This is the marker #314 relies on. T2 also corrects the comment at `backend/src/access/grant-admin/grant-admin.ts:7-12`. Registering a pending client and ending anything carry no such condition.

**Member changes of one office take turns.** Adding, removing, leaving, passing the ownership and closure also increment a counter on the office's document in the same transaction. The owner can be neither removed nor leave, so the last member is protected by the same rule (BR-011-11). A closed account never counts as a remaining member.

**Office provisioner.** In this order:

1. An office with this `subscriptionRef` exists: return it.
2. The account is the **owner** of an office now: return that office and log a warning with ids. Q9 makes this unreachable except for a second first checkout of the same buyer. A plain member is refused, because the plan is not theirs.
3. Otherwise create the office and the owner's membership in one transaction. On a duplicate key, read again.

The port's comment says "already created or has an office" (`backend/src/subscriptions/ports/office-provisioner.ts:25-27`). T12 narrows it to "is the owner of now": a buyer who left the office they created must not attach a new plan to their former colleagues' office. A failure is retried by the existing jobs, except when the buyer's account is deactivated, which has its own answer below. A closed buyer is #320's.

**Refund when the buyer is deactivated (Q17).** The provisioner answers "the account is not active" instead of failing. The plan side then stores the refund request with its reason, on the condition that the subscription still has no office, and asks for the refund that already exists (`completeRefund`, `backend/src/subscriptions/subscriptions-billing.service.ts:843`): every paid invoice back, then the plan ends at the provider.

- **Where it runs.** The refund lives in the billing service, which depends on the service that asks for the office, and `grant-admin` loads only the second. So the billing module registers itself at start as the one that refunds, like the closure hooks, and nothing moves. Where it is not registered, the daily job does it.
- The refund request is checked **before** the provisioner is called, so a later delivery creates no office. `attachOffice` also refuses once a refund was requested. If both happen in the same instant, the office just created, which nobody has used, is removed again in one transaction. The provisioner port gains that operation, which refuses an office with a second member, an invitation or a client.
- The daily job already finishes a refund that was requested and not completed (`backend/src/subscriptions/subscriptions-reconcile.job.ts:149-151`), so a failure in the middle repairs itself.
- Once the request is stored, the decision stands: a reactivation in the meantime does not create the office, and the person can buy again. A reactivation before the payment is confirmed creates the office as usual.
- **What the admin sees (Q25), with no e-mail.** The account's record shows a line once the refund is recorded, read from the subscription's reason and refund date, so there is nothing to send or to repeat. The deactivation dialog warns when the person has a first checkout open, which the record answers with `hasFirstCheckout`. The warning is information: it does not stop the deactivation. Both facts are subscription status, which BR-009-13 lets the record show; the wiki names them. The buyer gets no e-mail from us (BR-009-15).
- #320 can use the same path for a buyer whose account is closed.

**The office's name (Q1).** 1 to 80 characters, trimmed, with no line breaks and no link (`://`, `www.`, or a word such as `site.com`; "S.A." is fine), IP address or phone number (ten or more digits with only spaces, dots, dashes, parentheses or a plus sign between them), because it is printed in e-mails to other people.

- The name is a new optional field of the subscription record, set at the first checkout, and a new input of the provisioner port. The write that records the office on the subscription clears it, and so does the refund of Q17, so it is kept in one place only. #320 does the same for a closed buyer. A checkout for an existing office never asks for it.
- The API checks the name **after** `OFFICE_CREATION_UNAVAILABLE`, and answers `OFFICE_NAME_REQUIRED` when it is missing. The plans page asks for the name only on that answer. So until T18 a person sees exactly what they see today.

**One payment customer per office.** A person can now leave an office and buy a plan for a new one. A first checkout therefore never uses a customer that already belongs to an office: the stored lookup skips subscriptions with an office, a customer found at the provider is refused if any office has it, and the key that avoids duplicates uses the subscription's reference, not the account. Otherwise two offices would share one billing history and payment method. The present unit test that expects the reuse is replaced. #320, which defines the payer, builds on this.

**First checkout (Q9).** `OfficePlanSource` gains `hasFirstCheckout(accountId)`: any stored first checkout of the buyer that is still pending, or a plan in effect with no office. A record whose creation never finished stops counting after 2 minutes, as `backend/src/subscriptions/domain/checkout-guard.ts:7-11` already decides. An expired checkout counts until its record is removed, by the provider's notice or by the daily job.

- Accepting a member invitation changes the account first and then asks.
- Starting a first checkout stores its record, then changes the account with the same condition, and then reads the memberships again, from the relationships store (the bound source answers "none" until T18). If either refuses, it removes the record before anything reaches the payment provider, and answers `FORBIDDEN` for an admin, as today, or `ALREADY_IN_OFFICE`.
- #314 asks it inside the grant's transaction, after writing the account, and refuses.

Whichever side is first, the other one sees it. The read runs outside the session, for the reason written in the overview (3.2, #314). T12 comes before #314, so T12 adds that exception to ADR-006.

**Closure hooks.** `AccountClosureHookRegistry`, beside the personal-data registry and with the same self-registration, replaces the fixed list. It refuses two hooks with the same name. The hook interface and the personal-data types move to `privacy/contracts/` (AR-53). #320 registers its hook the same way. The offices hook ends the account's memberships and links and can be repeated. When the office is left with no member, it also cancels its pending invitations (Q3).

**Lookup for #320.** `membershipsOfAccount(accountId)` answers every membership, ended ones included. A second method answers an office's other members whose account is not closed. The rows stay findable by account until the purge.

**Authorship (BR-011-07).** There is one membership row per person and office, with a random code made at the first join and kept if the person returns. Every record names its author by **membership id**, never by account. Screens show the account's name while the membership is active, and otherwise "usuário removido" and the code. The purge only clears the account id on that row, so nothing else is rewritten. SPEC-016 can use the same id in journeys. `ActorPseudonymService` stays as it is, unused by offices.

**Client links.** `userId` is set only by an acceptance. The real source answers only links that were accepted once: active, or ended with their date. One that was declined, or cancelled before acceptance, is never returned, so it neither blocks the admin grant nor opens anything in M5. A member may register their own e-mail or a colleague's: BR-011-13 lets a member have investor links. The typed name has 1 to 120 characters and never appears in an e-mail. When an accepted link ends, the row drops the e-mail and the typed name, which nobody may see any more (Q16); a new registration makes a new row and matches the person by account when they accept. The older row stays, because BR-011-28 needs its end date in M5, and the list then shows only the newer one.

**Invitations.** One collection and one set of rules for both kinds.

- 32 random bytes, stored as a SHA-256 hash, valid for 7 days, used once (SC-06). One usable invitation per office, kind and address. Re-sending creates a new row and replaces the older one. Inviting an address that has a usable invitation, or a client still pending, is refused, and the screen offers to re-send. A re-send within 24 hours of the last e-mail is refused too, and the screen says from when it works.
- The link is `/convites#<token>`. Opening it changes nothing.
- **What authorizes the acceptance is the signed-in account's confirmed e-mail, equal to the invited one** (BR-011-10, BR-011-17). The token only shows which invitation the person opened. After signing in, `/convites` lists the account's pending invitations by that e-mail, so the token never enters `next`, a cookie or browser storage, and the person can finish on another device.
- The e-mail goes out after the transaction. Each attempt (time, outcome, sender's id) is kept on the invitation's row, which is the BR-008-33 record for every invitation. The delivery log is not used, even when the address has an account: it needs an account id, and one place for all means nothing depends on whether the person has one. The shared mail service already retries what is safe to retry (BR-008-32). If sending still fails, the member sees it and can re-send at once (Q24 c).
- The e-mail's text is the same with or without an account (BR-008-36), and starts with "Olá." (BR-008-44).

**Endpoints.** All need a session and a confirmed e-mail, except the preview. The office always comes from the caller's memberships (BR-002-11). Another office's id answers like a missing one (BR-002-12).

| Method and path | Who | Refusals beyond the common ones |
|---|---|---|
| `GET /api/office` | member | |
| `PATCH /api/office` | **owner** | `OFFICE_READ_ONLY` (Q14) |
| `GET /api/office/members` | member: current members with their role, and pending invitations with who sent them and when. For the owner only: which colleagues cannot receive the office because their account is deactivated | |
| `DELETE /api/office/members/:id` | **owner**, also when read-only | the owner's own row |
| `POST /api/office/owner-request`, the receiving membership in the body; `DELETE` | **owner**, also when read-only | `OFFICE_MEMBER_NOT_FOUND`; `OFFICE_HANDOVER_TARGET_INACTIVE`; `OFFICE_HANDOVER_REQUEST_OPEN`, except to the same colleague when the e-mail surely did not go out; `OFFICE_HANDOVER_EMAIL_LIMITED` less than 24 hours after the last e-mail to that colleague, with when it works; for `DELETE`, `OFFICE_HANDOVER_REQUEST_NOT_FOUND` |
| `POST /api/office/owner-request/dismiss`: the notice that the last request was declined or expired | **owner**, also when read-only | none; it never touches an open request |
| `POST /api/office/owner-request/accept`, `…/decline` | the member it was made to, also when read-only | `OFFICE_HANDOVER_REQUEST_NOT_FOUND`: one answer for expired, cancelled, replaced and not theirs |
| `POST /api/office/leave` | member, also when read-only | the owner: `OFFICE_HANDOVER_REQUIRED`, or `OFFICE_LAST_MEMBER` when alone |
| `/api/office/subscription`, all eight routes | **owner**, also when read-only | |
| `POST /api/office/invitations`, `POST …/:id/resend`, `DELETE …/:id` | **owner**, also when read-only | already a member of this office, or already invited; limits (Q11) |
| `GET`, `POST /api/office/clients` | member | already this office's client, pending included; `OFFICE_READ_ONLY`; limits |
| `POST /api/office/clients/:id/resend`, `DELETE …/:id` | member; pending clients only in M3 | `OFFICE_READ_ONLY` (Q4) |
| `POST /api/invitations/preview`, token in the body | public, throttled by origin | expired; not usable (one answer for unknown, used, cancelled and replaced) |
| `GET /api/invitations`, `POST …/:id/accept`, `POST …/:id/decline` | the invited account | already in an office; self-advised; admin (Q8); first checkout open (Q9); a client accepting or declining while the office is read-only: `INVITATION_ON_HOLD` (Q4, Q18), which does not say why |
| `GET /api/client-links`, `POST …/:id/end` | the investor (Q6) | |

- The preview answers the kind, the office's name and the expiry, and never the invited address.
- Registering a client answers the same whether or not the person has an account, another office or an admin capability (BR-002-04).
- `GET /api/office` also shows an open ownership request to the owner and to the member it was made to, and to nobody else.
- An owner-only route tells a member of the same office that only the owner may do it. To anyone else the office does not exist.
- The client list reads name, e-mail and phone from the account only while the link is active. For a pending link it shows what the office typed; for an ended one, as the account's name only (Q16), or the name the office typed when it was never accepted (Q24 f).

### 3.3 Data and migrations

| Collection | Main fields | Unique indexes | Deleted when |
|---|---|---|---|
| `offices` | `ownerId` equal to its own id, `name`, `renames` (author and time, without the old name), `subscriptionRef`, change counter, `ownerRequest` (to, by, asked, until, declined), `ownerChanges` (from, unless there was no owner; to; by, or that the operator did it; when) | `subscriptionRef` | Never (BR-010-16), except an office created in the same instant as its refund (Q17, 3.2), with its one membership |
| `officeMemberships` | owner, `userId` or null, `role`, `code`, when the last takeover e-mail was sent, `status`, `periods` (joined, ended, by whom, how) | `userId` while active (BR-011-04); owner while active with the role `owner`, so there is only one; owner + `userId`, only while `userId` is set, because many purged rows have none; owner + `code` | Never. The purge clears `userId` |
| `officeInvitations` | owner, kind, e-mail, `clientLinkId`, token hash, `invitedBy`, sent, expires, status, attempts, who ended it and when | token hash; owner + kind + e-mail while pending | 7 days after it stopped being usable (Q10) |
| `clientLinks` | owner, e-mail, typed name, `userId` or null, `status`, dates, who registered and ended it and on which side | owner + e-mail while pending or active | 7 days after it ended, only if never accepted (Q10); with the investor's account (BR-010-17) |

- All four are owned collections (`ownerType`, `ownerId`), with an isolation spec each. Looking an account up uses a single-field index on `userId`, which AR-11 does not restrict.
- A daily job deletes both and logs counts only (SC-28). It computes the date from the typed setting on each run, so a shorter period set by the lawyer also reaches the older rows.
- The methods that do not take the owner from a writable context are few, named for their case and listed in ARCHITECTURE §4 (AR-12): member management and passing the ownership in a read-only office, creation by a first payment, acceptance and decline by a confirmed e-mail, ending by the investor, closure, purge, and the reads by account.
- **Migrations:** T2, T8 and T10 each add one that only creates indexes (expand, no `contract` flag), with the next free number at the time. #169 also takes one. T8's also adds a partial index on `releaseOwedSince` of `subscriptions`, declared in the schema, for the query that T6's repair makes every 10 minutes (AR-27). Undo by redeploying the previous release, which ignores the new collections and indexes.
- `users.relationshipChangeCount`, and the office name and `payerAccountId` on the subscription, are optional and need no migration.

### 3.4 Frontend

| Screen | Where | Task |
|---|---|---|
| Office name before the first checkout (Q1) | dialog on `/plans` | T14 |
| Office: name, the caller's role, the owner's name, leave; rename for the owner; the ownership request, to accept or decline | `/office`, menu "Dados do escritório" | T14 |
| Team: members with their role, pending invitations; for the owner also invite, remove, and ask to pass the ownership, saying what happens to the plan and the card (Q19, Q26) | `/office/members`, menu "Equipe" | T14 |
| Plan, for a new owner: the renewal has stopped, until when the plan works, and adding a card to continue (Q19) | `/office/plan` | T15 |
| Plan, for a member: menu item and "Assinatura" hidden; the address shows a short page naming the owner; `/plans` offers no purchase | `/office/plan`, `/plans`, menu | T15 |
| Banner: the owner's as today; the members' only once the plan has lapsed (Q23) | application banner, `/office/plan` | T15 |
| Deleting the account while owner: what to do first, with a link to the team | account area, and the admin's close dialog (Q22) | T15 |
| Admin: the refund's line in the account's record, and the warning on the deactivation dialog (Q25) | `/admin` accounts | T15 |
| Invitation: signed out, right account, wrong account, unconfirmed e-mail, admin, already in an office, expired, on hold (Q4), not usable, accepted, declined | `/convites`, outside the shell | T16 |
| Clients: list, register, re-send, cancel | `/office/clients`, menu "Investidores" | T17 |
| Escritórios que me atendem | card on `/profile` | T17 |

- **Frames (DS-30):** drawn. The four e-mails are approved: M3 on 2026-12-27, and M1, M2 and M4 on 2026-12-28, with their exact texts on #11. No screen is approved. All questions are answered. They show the owner's and the member's view of each screen, on phone and desktop, with loading, empty, error and read-only states, choices side by side, and the e-mails with their texts. The frames also show how the owner sees that a colleague's account is deactivated and cannot receive the office. The owner approves them on #11. "Dados do escritório" (`/office`) is a new menu label, chosen by the owner on 2026-12-27, which T14 adds to DESIGN.md's menu. The other labels are the ones DESIGN.md already records (`docs/guidelines/DESIGN.md:249`).
- **Where the role comes from.** `GET /api/auth/me` answers `officeRole` (`owner`, `member` or none), for the menu and the pages. The pages use it only to show or hide; the server decides.
- The pages use the existing patterns (`DataTable`, `StatusBadge`, `ConfirmDialog`, `EmptyState`, `Pager`) and the data access of `/office/plan`. No new library.
- **Texts that become untrue** (`frontend/messages/pt-BR.json`): "Todos os membros receberam um e-mail com este aviso" (`:1505`, because of Q23), and "A assinatura não é cancelada" on the deactivation dialog (`:1999`), and "Nada foi apagado e as assinaturas continuam como estavam" (`:1934`), both because of Q17. Tests pin the first two. Also "Outro membro já está cancelando este plano" (`:243`), because only the owner cancels.
- The card on `/profile` appears only when the account has a link, so nobody sees it before T18.
- The page of the invitation gets the protections of the unsubscribe page: no referrer, no index, and the Sentry scrubber (`frontend/next.config.ts:50-65`, `frontend/lib/sentry-scrubber.ts:11-12`).
- Sign-in and sign-up receive `next=/convites`, with no token. No change to `safeNextPath`.

### 3.5 Security and privacy

- **While closed.** Until T18 no account has a membership or a link, so every office route refuses, no invitation can exist, and the menu items and the profile card show for nobody. Each PR is harmless once live.
- **E-mail for the ownership request.** A new account notification that cannot be turned off (BR-008-08). It names the office and the person asking, and links to the office's page, with no token: accepting needs the member's own session.
- **Roles.** Each owner-only route is refused to a member on the server, and tested with a crafted request. A plain member never receives plan, price, charge or invoice data in any answer.
- **BR-002-21** holds in both directions through the account's document. **BR-002-04** through answers and e-mails that never depend on what the platform knows about the person.
- **Purge and export.** The providers claim the three collections with personal data. The purge deletes the person's client links, and also the pending ones and the invitations addressed to their e-mail, which it reads before the account's address is erased (as `backend/src/auth/auth.personal-data.ts:39-46` does). The export has the person's own memberships, links and pending invitations, and nothing of the office's clients (BR-010-10).
- **Inventory** rows in SECURITY.md §9 and draft policy topics go in the PR that adds each field (SC-25, Q12).
- **Limits** (Q11, Q24) are counted per office (20 in 24 hours), and per office and address (1 in 24 hours, member and client invitations together), never across offices: a refusal that depended on another office would reveal it (BR-002-04). An e-mail counts from the moment it is about to be sent, and stops counting only when a failure is recorded, so a crash cannot be used to pass the limit. They are counted from the invitation rows inside the transaction that takes the office's turn, so parallel requests cannot pass them.
- Every backend task touches authorization, a public endpoint or payments, so every one gets the security pass (SC-33). So do T16 and T18.

### 3.6 Tests

- **Isolation** (blocking gate): one spec per collection, two offices sharing one investor, and the owner of one office refused in the other. `backend/test/isolation/office-subscription.isolation.spec.ts` and the unit and component specs that today let any member manage the plan are changed to the owner, each with a refused member beside it.
- **Integration, on real MongoDB:** the same payment event twice at once gives one office; accepting the ownership against the receiving person leaving, being removed, being deactivated and closing; the owner closing against an invitation being accepted; the request accepted twice, after it expired, and while the owner cancels it or closes the account; never two owners, and never none while a member can sign in; a new owner's card kept by the repair, and the renewal resumed; **the release failing at each step, with the new owner undoing the cancellation meanwhile: the old card is never charged**; the ownership passed inside the 7 days with no refund; each state of the plan when the ownership passes; the former owner refused on the next request; acceptance against `isAdmin` being set, both orders; acceptance against a first checkout, both orders; acceptance against closure; a declined and a cancelled client absent from the real source; the same invitation accepted twice at once; both limits in parallel, and a failed e-mail that does not count for the address; a removed member refused on the next request with the **real** source and a live session; the hook repeated; purge and export, with **two** purged members of one office; a deactivated buyer refunded once, with the payment event delivered twice, the provider failing half way, and a reactivation before, during and after it, with no office left behind; two offices bought by the same person, one after the other, with separate customers and billing histories.
- **Unit:** the state of an invitation and of a client, and the member rules, are pure functions in `offices/domain/`, under the 100% branch gate (TS-24). Expiry uses the injected clock.
- **Structural:** the pinned lists of personal-data providers, the names of the registered closure hooks and guards, a list of the owner-only routes, and that `OfficesCoreModule` does not reach `AuthModule`.
- **E2E while closed:** the E2E stack, which already replaces providers (`backend/test/e2e-stack/main.ts:39-48`), also binds the real sources and provisioner, and the seed adds offices. T14 corrects the notes that say no office may exist there (`frontend/e2e/support/routes.ts:115-118`, TESTING §6). T18 removes the replacement.

## 4. Tasks

| Done | Task | Issue | What it delivers | Rules | Depends on | Level | PR |
|---|---|---|---|---|---|---|---|
| [x] | T1 | #11 | Closure-hook registry with self-registration, and `privacy/contracts/`. No change in behaviour. Updates `backend/README.md`, `docs/runbooks/account-purge.md` and ARCHITECTURE §13, which name the fixed list | BR-010-14, AR-53 | None | Standard | #377 |
| [x] | T2 | #11 | Offices and memberships with their role: models, store, account marker, real membership source with the role (not bound), `requireOfficeOwner()`, lookup for #320, export and purge (the registry test asks for them with the model), `GET /api/office` and `GET /api/office/members`, members and account-offices sources (not bound). | BR-011-01, 04, 05, 07; BR-002-03, 21; BR-010-16; BR-012-20 | T1, Q2; #169's T1 | Deep | #378 |
| [x] | T3 | #11 | Rename and remove, for the owner; leave, for a member | BR-011-03, 11 to 13, 38 | T2, Q14, Q15, Q24 | Deep | #380 |
| [x] | T4 | #11 | Passing the ownership: request, cancel, accept, decline, and its e-mail; closure guards in both closing transactions; the offices closure hook. Updates `docs/runbooks/account-purge.md` again | BR-011-39, 40; BR-010-13, 14; BR-009-22 | T3, Q3, Q15, Q20, Q22, Q27; the e-mail's frame | Deep | #388 |
| [x] | T5 | #11 | The plan is the owner's: the eight routes, the members' notice, `officeRole` in `GET /api/auth/me`, and the failed-payment e-mail. Once `OfficePlanState` says that the plan has lapsed, the e-mail of the ownership request uses its ended-plan paragraph from the lapse on, not only once the office is read-only. Updates ARCHITECTURE §13, ADR-005 and `backend/README.md` | BR-012-11, 20, 28 | T4, Q23; #169's T1 | Deep | #390 |
| [x] | T6 | #11 | The payer after a change of owner: the three operations of the payment port, the release in four steps, in `SubscriptionsModule`, its repair every 10 minutes and in the daily job, the new owner's card. The release also finds a checkout that the former owner opened in the same instant as the change, whose buyer is not the present owner. Updates ADR-005 and `docs/runbooks/stripe-billing.md` | BR-012-19, 31; BR-010-15 | T5, Q19 | Deep | #392 |
| [x] | T7 | #11 | The operator's command that passes the ownership, also for an office with no owner, with a dry run, and its runbook | BR-011-43; BR-009-22 | T4, T6, Q21, Q22 | Deep | #396 |
| [ ] | T8 | #11 | Invitations, sending: the rules, the owner's member invitations and their e-mail, re-send, cancel; limits; export, purge and the daily deletion. Its migration also adds the index of the payer release's repair | BR-011-08, 09, 14, 38, 41, 42; BR-008-08, 33 | T4, Q3, Q10, Q11, Q12, Q24; the e-mail's frame | Deep | |
| [ ] | T9 | #11 | Invitations, accepting: preview, the person's list, accepting a member invitation | BR-011-04, 09, 10, 38; BR-002-21 | T8, Q8 | Deep | |
| [ ] | T10 | #11 | Clients, the office's side: model, register, list, re-send, cancel, the e-mail; export, purge and the daily deletion for them | BR-011-15, 16, 20 to 22, 35, 38, 41, 42; BR-002-04; BR-010-17; BR-008-36 | T9, Q4, Q5, Q10, Q12, Q16, Q24; the e-mail's frame | Deep | |
| [ ] | T11 | #11 | Clients, the person's side: accept, decline, the investor's offices and leaving; real client-link source (not bound); its part of the closure hook | BR-011-16 to 19, 27, 35, 36; BR-002-07, 21 | T10, Q3, Q4, Q6, Q18 | Deep | |
| [ ] | T12 | #11 | First payment: provisioner (not bound), the office's name, one customer per office, `hasFirstCheckout`, and the turn-taking with admin and memberships. The status of a checkout says only whether that payment was confirmed, whatever happens to the office's plan afterwards. When the office of a first payment already has another owner by the time it is attached, and that owner has not added a payment method yet, the release of the payer is marked as owed there. Updates ARCHITECTURE §13 and ADR-005 (the provisioner's contract, one customer per office) and ADR-006 | BR-011-02, 03; BR-002-04, 21; BR-012-06, 07 | T9, Q1, Q9 | Deep | |
| [ ] | T13 | #11 | The automatic refund when the buyer is deactivated, and the two facts for the admin's screens. Updates `docs/runbooks/stripe-billing.md` | BR-012-30; BR-009-13, 15, 16 | T12, Q25 | Deep | |
| [ ] | T14 | #11 | Screens: name before checkout, `/office`, `/office/members` with the ownership request, menu; the team page without the terms dialog; the ownership request among the account e-mails of the preferences page, as one that is always sent (BR-008-07). E2E stack with the real sources, and the office, member and client part of the reference workload. Updates DESIGN.md's menu | BR-011-03, 08 to 14; BR-003-08; BR-008-07 | T4, T5, T11, T13, frames; #169's T1 | Standard | |
| [ ] | T15 | #11 | Screens: the plan for the owner, with "add your card" for a new one, and for a member, `/plans`, banner, menu, account area and the refused closure, the admin's two notices on the refund (Q25), and the texts of 3.4 that become untrue. Updates DESIGN.md §10 | BR-012-11, 20, 28; BR-010-13 | T6, T14, frames, Q22, Q23, Q25 | Standard | |
| [ ] | T16 | #11 | Screen: `/convites`, for both kinds | BR-011-10, 17, 18, 27; BR-010-01 | T15, frames, Q13, Q18 | Standard | |
| [ ] | T17 | #11 | Screens: `/office/clients` and "Escritórios que me atendem" | BR-011-20, 21, 22, 35, 36 | T16, frames, Q7 | Standard | |
| [ ] | T18 | #11 | **Opening PR:** binds the two access sources, the provisioner and the members and account-offices sources; removes the E2E replacement; corrects the texts that say offices are closed: `docs/runbooks/stripe-billing.md`, SECURITY.md SC-22, ARCHITECTURE.md §4 and §13, `frontend/README.md`, and the comments in the ports | BR-011-02, 12; BR-002-14, 15; SC-30 | T1 to T17; #314 merged; #320 live; #269 and #268 done (with Q12's text) | Deep | |

**Models on Claude Code:** the cheapest that meets each level. The owner approves this table with the plan (DV-40).

| Level | Used for | Model and effort | Cost reason |
|---|---|---|---|
| Light | Searches, formatting, running the checks, commit messages | Haiku, low | The cheapest model. These steps follow fixed commands |
| Standard | T1, T14 to T17, and the code pass of every PR | Sonnet, medium | Known patterns, with the behaviour fixed by the API, the frames and written rules |
| Deep | T2 to T13, T18, the security passes, and this session's orchestration and frames | Opus, high | The cheapest model that meets Deep. Races between transactions, isolation and payments are hard to reproduce and costly to get wrong |

**Order:**

1. T1 starts at once, but not while #169's T2 is open: both edit `backend/src/users/users.personal-data.ts`. The owner's answers come before T2, and the frames are drawn meanwhile.
2. T2 waits for #169's T1, because both edit `users.service.ts` and `user.schema.ts`, and takes turns with #169's T2, which edits the schema and the migrations' registry. Then T3 to T13, one after another. T7 needs T4 and T6, and T12 does not need T10 or T11, so these can move if an answer takes longer.
3. #320 can start after T13, because T6, T12 and T13 change the payer, the customer rule and the refund it builds on. T15 comes before #320's change to the admin's close dialog, which both edit. #314 can start after T11 and T12, when all the relationship writes and `hasFirstCheckout` are on `main`.
4. T14 after #169's T1, which edits the account menu. Then T15, T16 and T17 in sequence: all edit `frontend/messages/pt-BR.json` and `frontend/e2e/support/routes.ts`.
5. T18 last.

## 5. Rollout

| Task, or the owner's issue | Migration | Can it be undone? | Backup first? | Owner's steps | New settings and their default |
|---|---|---|---|---|---|
| T1 | None | Yes, redeploy | No | None | None |
| T2 | Indexes, expand | Yes, redeploy | No | None | None |
| T3, T4 | None | Yes, redeploy | No | None | None |
| T5, T6 | None | Yes, redeploy | No | None: no new provider event or setting | None |
| T7 | None | Yes, redeploy | No | Run the command only when support confirms a request, following the runbook | None |
| T8 | Indexes, expand; one of them on `subscriptions` (`releaseOwedSince`, partial) | Yes, redeploy | No | Approve the frames and texts on #11, for T4, T8, T10 and T14 to T17 | Invitations per office in 24 h (20); hours between two e-mails of one office to one address (24); days kept after an invitation ends (7); the deletion job's `*_ENABLED` flag (on in production, off in tests: AR-04) |
| T9 | None | Yes, redeploy | No | None | None |
| T10 | Indexes, expand | Yes, redeploy | No | None | None |
| T11 | None | Yes, redeploy | No | None | None |
| T12 to T17 | None | Yes, redeploy | No | None | None |
| T18 | None | Only until the first office is paid for. After that, going back would take paying members' access away, so problems are fixed forward | No | The steps below | None |

**Before T18, the owner:** publishes the policy (#269, with Q12's text) and sets up Google Cloud (#268); goes through the setup list of `docs/runbooks/stripe-billing.md`, since T18 is what allows the first real payment.

**How we know it works in production:** after T1 to T17, the usual health check, and a first checkout is still refused. After T18: a first checkout creates an office with its name; a second account accepts a member invitation and sees no plan page; the ownership passes to it, once it accepts, and back; a third accepts a client invitation; the removed second account is refused on its next request. The first plan can be cancelled within 7 days for a full refund (BR-012-29).

## 6. Rule coverage

"Waits" means that the task does not tick that part. Rules BR-011-39 to 43, BR-012-30 and 31, and the numbers of SPEC-011's criteria, are those of the proposed wiki text (section 8), which is published before T2.

| Rule or criterion | Task | Proven by |
|---|---|---|
| BR-011-01 | T2, T10 | Isolation specs. Waits: profiles and analyses (M4), journeys (M5) |
| BR-011-02, BR-012-07 | T12, T18 | Integration: activation, the same event twice, two checkouts of one buyer |
| BR-011-03 | T3, T12, T14 | API and component specs |
| BR-011-04 | T2, T9 | Unique index; integration with two acceptances at once |
| BR-011-05, BR-002-03 | T2 to T10 | API specs with an owner and a member on every route. Waits: profiles, analyses, journeys |
| BR-011-39, passing the ownership | T4, T14 | Integration with races; e-mail spec; E2E |
| BR-011-40, BR-010-13, the owner leaving or closing | T4, T14, T15 | Integration with races; E2E |
| BR-011-41, limits | T8, T10 | Integration with parallel requests and the clock |
| BR-011-42, deletion after 7 days | T8, T10 | Integration with the clock; the job's flag |
| BR-011-43, BR-009-22, the operator's command | T4, T7 | Command spec; integration of the admin's closure |
| BR-012-11 | T5, T15 | API and isolation specs: owner allowed, member refused; component specs |
| BR-012-19, 28 | T5, T6 | API specs with the owner and a member |
| BR-012-31, the payer after a change of owner | T6 | Integration: each step failing, repeated by the repair, resumed by the new owner. The refund at closure (Q26): #320 |
| BR-012-30, BR-009-13, 16, the refund of Q17 | T13, T15 | Integration with the provider's fake; component specs of the admin's screens |
| BR-008-08, the new notice | T4 | E-mail spec |
| BR-011-06 | Done | SPEC-012. T18's check reads the plan through the real membership |
| BR-011-07 | T2, T3, T8 | API spec: name while active, code afterwards. Waits: journey history (M5) |
| BR-011-08, 09 | T8, T9 | API specs with the clock; e-mail spec |
| BR-011-10 | T9, T16 | API and E2E. The self-advised refusal is there and unit-tested; it takes effect with M5 |
| BR-011-11 | T3, T4 | Integration: the owner alone, and the owner with others |
| BR-011-12 | T3, T18 | Integration with the real source and a live session |
| BR-011-13 | T3, T10 | API spec: searcher features stay (T3); the clients stay with the office (T10). Waits: profiles, analyses, journeys |
| BR-011-14 | T8, T14 | API and component specs |
| BR-011-15, 16, 19 | T10, T11 | API and isolation specs |
| BR-011-17 | T11, T16 | API and E2E. Waits: profiles for pending clients (M4) |
| BR-011-18 | T11, T16 | E2E: the same account keeps its favorites and gains the investor persona |
| BR-011-20 | T10, T11, T17 | Isolation spec on the exact fields. Waits: profiles, analyses, journeys |
| BR-011-21 | T10, T17 | API and component specs: status and expired invitation. Waits: profiles (M4), journeys (M5) |
| BR-011-22 | T10 | API spec |
| BR-011-35 | T10, T11, T17 | API specs with the clock, as Q5 says |
| BR-011-27 | T11, T16 | API and E2E |
| BR-011-36 | T11, T17 | API and E2E |
| BR-011-38 | T3 to T11 | API specs on a read-only office. Waits: profiles, analyses, journeys, documents |
| BR-011-23 to 26, 28 to 34, 37 | Not here | M5, with SPEC-016. An e-mail whose link ended can be registered again (the start of BR-011-28), but the rule is ticked in M5 |
| BR-002-04 | T10, T12 | Isolation: the same answer and e-mail in every case; two offices of one buyer never share a customer |
| BR-002-07 | T11 | The source answers links that ended after an acceptance, with their date, and no others. Waits: journeys (M5) |
| BR-002-21 | T9, T11, T12 | Integration, both orders; the grant's side in #314 |
| BR-010-01 | T16 | E2E: sign-up from an invitation asks for the terms |
| BR-010-16, 17 | T2, T4, T8, T10, T11 | Purge specs. Waits: journeys (M5) |
| BR-012-20 (who is told) | T5, T18 | Integration: only the owner is told, and never when deactivated |
| Criterion 1, office after payment, rename | T3, T12, T18 | Integration; production check |
| Criterion 2, member with no account | T8, T9, T16 | E2E. Waits: journeys |
| Criterion 3, what a member cannot do | T3, T5, T8 | API specs with crafted requests |
| Criteria 4 and 5, passing the ownership; the owner leaving or closing | T4, T14, T15 | Integration and E2E |
| Criterion 6, limits | T8, T10 | Integration |
| Criterion 7, "usuário removido" | T3, T8 | The row and its code stay (T3); API spec of the text, where an author is first shown (T8). Waits: journeys |
| Criterion 8, wrong or unconfirmed e-mail; 9, day 8 and re-send; 10, office X then Y | T8, T9, T16 | API specs |
| Criterion 11, removed with an open session | T3 | Integration. Waits: profiles, analyses, journeys |
| Criterion 12, B's journey stays | Not here | M5 |
| Criterion 13, last member | T3, T4 | Integration |
| Criteria 14, 15, 17, 18 and 19, registering, accepting, expiry, duplicates | T10, T11 | API and isolation specs |
| Criterion 16, client with no account | T11, T16 | E2E. Waits: the profile (M4) |
| Criterion 20, two offices, one investor | T10, T11 | Isolation, for clients. Waits: profiles, journeys |
| Criterion 21, client list | T10, T17 | Status only. Waits: profiles, journeys |
| Criteria 22, 24, 26, 27, 28 and 30 | Not here | M5 |
| Criterion 23, ending from the investor's side, declining | T11 | The link and the decline. Waits: journeys, profiles |
| Criterion 25, ending a pending link from the office | T10 | API spec |
| Criterion 29, read-only office | T3 to T11 | API specs. Waits: profiles, journeys |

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
| 2026-12-26 | An office has two roles, owner and member, with the five rules of section 2 | Every member equal (D-09, BR-011-05, DL-012-08) | Owner |
| 2026-12-26 | Q1 to Q3, Q5 to Q9 and Q12 to Q14: option A | In section 2 | Owner |
| 2026-12-26 | Q4: while the office is read-only, an invited client cannot accept either | They could still accept (this session's recommendation) | Owner |
| 2026-12-26 | Q10: 7 days. Q11: 20 invitations a day per office | 30 days; 50 a day (this session's recommendations) | Owner |
| 2026-12-26 | Q15: the owner hands the office over first, and only to an active member | Refuse only when no active member would remain | Owner |
| 2026-12-26 | Q16: after a client leaves, the office sees the account's name only | What the office typed; the account's name and e-mail | Owner |
| 2026-12-26 | Q17: a buyer deactivated before the first payment is confirmed is refunded automatically, and the admin is told | The plan waits and keeps being charged (this session's recommendation) | Owner |
| 2026-12-26 | Q18: an invited client cannot decline either while the office is read-only | They could still decline (this session's recommendation) | Owner |
| 2026-12-26 | Q19, Q21, Q22, Q23 and Q26: option A | In section 2 | Owner |
| 2026-12-26 | Q20: the new owner must accept, within 7 days, and the request can be cancelled | At once, with an e-mail (this session's recommendation); a request with no time limit | Owner |
| 2026-12-26 | Q24: one office writes to the same address once in 24 hours. The other readings are right | 1 every 2 minutes and 5 an hour (this session's reading); 3 a day; no separate limit | Owner |
| 2026-12-26 | Q25: the admin sees the refund in the account's record and a warning when deactivating, with no e-mail | An e-mail to every admin (this session's recommendation) | Owner |
| 2026-12-26 | Q27 to Q29: option A | In section 2 | Owner |
| 2026-12-26 | The command that passes an office only passes it; support decides how to treat each request | Writing to an active owner and waiting 15 days first (this session's recommendation) | Owner |
| 2026-12-26 | After the ownership passes, the old payment methods are removed, so any method found later is the new owner's | A provider event for a new payment method, which needs a new webhook setting and can be missed | This session, after the third plan review; approved with this plan |
| 2026-12-26 | Until the old card is gone, everything that could charge the plan first finishes removing it | Trusting that a card found at the provider is the new owner's | This session, after the fourth plan review; approved with this plan |
| 2026-12-26 | The role is a field of the membership, with a unique index for the owner | The owner's id on the office, which each request would have to read as well | This session; approved with this plan |
| 2026-12-26 | A closure is refused by a guard inside the closing transactions | A check before the closure, which an acceptance at the same moment could pass; a hook, which runs too late to refuse | This session; approved with this plan |
| 2026-12-27 | The closure-hook registry has a module of its own and checks a hook's name when it registers | Keeping the registry in the rights module: that one imports `AuthModule`, so a module below it could not register a hook without a cycle. Leaving the name rule as a comment only | This session, while building T1 |
| 2026-12-27 | The office's name and "Sair do escritório" have their own page, "Dados do escritório" | At the top of "Equipe" | Owner |
| 2026-12-27 | The types of the members and account-offices sources are in `offices/contracts/`; the tokens and their defaults stay in the modules that bind them | Types beside the tokens: `offices` would import the modules that will import it, a cycle | This session, while building T2 |
| 2026-12-27 | The confirmed-e-mail guard and three decorators that every controller uses moved to `auth/contracts/` and `privacy/contracts/` | New entries in the lint baseline, which may only shrink | This session, while building T2 |
| 2026-12-27 | Joining an office changes the account's document itself (`relationshipChangeCount`) and refuses an admin or an account that is not active. So, instead of what 3.2 says, that change need not be the transaction's first write, and only a relationship given without joining (T4, T11) makes it on its own | Each caller changing the account first, which one of them could forget | This session, after T2's security review |
| 2026-12-27 | The policy topics of each PR go in the draft of the next version: `privacy-0.3-draft.md` until 0.3 was published (#391), `docs/legal/privacy-0.4-draft.md` since | Editing version 0.2, whose text is pinned and never edited | This session, after T2's code review |
| 2026-12-27 | The purge ends a membership that is still active in the same write that clears its account | Refusing to purge until a hook has ended it, which would delay the deletion | This session, while building T2 |
| 2026-12-27 | The data export shows the office's current name, also to a former member | The name as it was when they left (this session's recommendation); no name | Owner |
| 2026-12-27 | An office's name with a phone number in it is refused | Accept it; decide at T8 | Owner |
| 2026-12-27 | A phone number in an office's name is ten or more digits, so a range of years, a CEP and a number with no area code are accepted | Eight or more digits (this session's recommendation) | Owner |
| 2026-12-27 | The e-mail of the ownership request (frame M3) is approved as drawn, on desktop and phone. When the office's plan has ended, its second paragraph is "O plano do escritório terminou. Se você aceitar, pode assinar um novo com o seu cartão." | One text for both cases, which would be untrue once the plan has ended | Owner |
| 2026-12-27 | A refused closure has a code and a text of its own for the holder and for the admin | `OFFICE_HANDOVER_REQUIRED` for all, whose text speaks only of leaving the office | This session, while building T4 |
| 2026-12-27 | In the e-mail of the ownership request, the owner's name follows the same rule as the office's: with a link, an IP address or a phone number in it, the e-mail says "O titular" | Refusing such names at sign-up and in the profile, which would not cover the names already stored | This session, after T4's security review |
| 2026-12-27 | An ownership e-mail whose outcome is unknown counts for the 24 hours | Counting only the ones known to have been accepted, which could send two in one day | This session, after T4's security review |
| 2026-12-28 | In the e-mail of the ownership request, "O titular" stands for a name that is missing or cannot be printed | Another word; refusing such names | Owner |
| 2026-12-28 | An ownership request ends, on its last day, at the hour it was made | At the end of that day | Owner |
| 2026-12-28 | An account can make 10 ownership requests an hour | Another number | Owner |
| 2026-12-28 | The e-mails M4 (failed payment), M2 (invitation to the team) and M1 (invitation to be a client) are approved, with the texts on #11. M4 changes only its footer | The frames as first drawn, which left out M4's greeting by name and its link, and said in M1 and M2 what is not true in every case | Owner |
| 2026-12-28 | An office may have a name that imitates the platform or the Caixa. "O escritório" before the name and the footer of the invitations are the only guard | Refuse both names (this session's recommendation); decide at T8 | Owner |
| 2026-12-27 | The plan's routes ask for the owner with a second method of the access context, `resolveOwnedOffice()`, which takes the office a request may name and lets the support view of an owner read | `requireOfficeOwner()` alone, which takes no office and refuses that view, against BR-002-25 | This session, while building T5 |
| 2026-12-27 | An office whose plan is not known counts as lapsed for its members and in the ownership request's e-mail, with no date | Saying nothing of the plan while the office is read-only | This session, while building T5 |
| 2026-12-28 | An e-mail of a failed payment whose outcome is unknown counts as sent, as the ownership one does | Sending again when the provider repeats the event, which could give the owner two e-mails for one charge (BR-008-31) | This session, after T5's security review |
| 2026-12-28 | The release of the former payer is written with the change of owner itself, as a mark on each subscription. Its repair runs every 10 minutes and in the daily run | Only the daily job, comparing the payer with the owner: a renewal is charged about an hour after its invoice is made, so a daily repair could come too late | This session, while building T6 |
| 2026-12-28 | The billing portal also finishes the release first, like the actions that charge | Leaving it open: its page shows the customer's cards, and takes the former owner's for an unpaid invoice | This session, while building T6 |
| 2026-12-28 | A failure to stop the renewal does not hold back the removal of the card, nor the other way round | The steps strictly in order, which would leave the card in place while the renewal cannot be stopped | This session, while building T6 |
| 2026-12-28 | Who accepts, and who asks for something of the plan, waits for the release for 10 seconds at most | Waiting as long as the provider takes, which can be minutes | This session, while building T6 |
| 2026-12-28 | The provider's documentation does not say whether a refund reaches a card that was removed, nor what a default says after it. Both are points to confirm in test mode, in the runbook | Taking either for granted | This session, while building T6 |
| 2026-12-28 | While the release is owed, every payment method of the customer is removed, whatever its date | Removing only those made before the change: a card saved later on a page the former owner still had open would pass for the new owner's | This session, while building T6 |
| 2026-12-28 | The unpaid invoice of the former owner's upgrade is voided, and the one of a renewal stays | Leaving both open: the new owner's card could be charged for a change they did not ask for | This session, while building T6 |
| 2026-12-28 | The index of the repair's query (a partial one on `releaseOwedSince`) comes with T8's migration. No office can exist before T18, so until then nothing can be owed and the collection is small | A migration in T6 only for it | This session, while building T6 |
| 2026-12-28 | When the office of a first payment already has another owner by the time it is attached, and that owner has not added a payment method yet, T12 marks the release of the payer as owed there | Leaving it to the new owner's next request, which finds and repairs it: until then the buyer's card stays in place and could pay a renewal | This session, while building T6 |
| 2026-12-28 | The two texts of the payer's release, `PAYER_RELEASE_PENDING` and `PAYMENT_METHOD_REQUIRED`, are approved as written | None proposed | Owner, before T6's merge |
| 2026-12-28 | The limits of the payer's release are accepted as built (ADR-005 and `docs/runbooks/stripe-billing.md`) | None proposed | Owner, before T6's merge |
| 2026-12-28 | A page of the payment provider that the former owner already has open cannot be closed by us: this limit is accepted (ADR-005) | None known: the provider offers no way to end it | Owner, before T6's merge |
| 2026-12-28 | The operator's command makes the change only with the code of a dry run. The code is a digest of every line that was shown (names, the state of both accounts, the open request, the plan with its date, a release that is owed), of the ids and of the counter of the office's member changes. It is computed again inside the transaction, with the plan read just before it | A question to answer with "yes", which confirms whatever is there by then; a flag with no code, which can be run with no dry run | This session, while building T7 |
| 2026-12-28 | An account is a member of one office at most (a unique index), so the command finds the office by itself, and `--office` only refuses when it is another one | A list of the account's offices to choose from, a case the database does not allow | This session, while building T7 |
| 2026-12-28 | The dry run ends with what to add to the command, `--confirm <code>`, and not with the whole command: the output never has an e-mail address, and the command is typed another way inside the container | Printing the whole command, with the address in it | This session, while building T7 |
| 2026-12-28 | The connection of the command creates no collection and no index, so the dry run writes nothing. The migrations build both | The usual connection, on which Mongoose creates what is missing as soon as it starts | This session, while building T7 |
| 2026-12-28 | The dry run says how the plan stands from our own records, through a new question of the port for a change of owner | Asking the payment provider, which a dry run must not do; reading the subscriptions from `offices`, which would be a cycle | This session, while building T7 |
| 2026-12-28 | In production the command is run with `docker compose exec`, whose output Docker does not keep, because it has names | `docker compose run`, whose output goes to the log of a new container | This session, while building T7 |
| 2026-12-28 | In what the command prints, a name comes last on its line, in full, after the office's id or the state of the account, and a long line goes on in indented rows. So a name can hold any text and is never read as another line, or as the state of an account | Cleaning a name of every character that looks like a quote or a blank, and cutting it: the lists are never complete, and a cut name cannot be checked | This session, while building T7 |
| 2026-12-27 | A word in the office's name counts as a link when a dot is followed by two or more letters, whatever they are. So "Cia.Ltda" needs a space | A list of the real domain endings, which changes all the time | This session, while building T3 |

## 8. Others

- **Risks:**
  - Rule 4 makes the deletion of a person's data wait for a step of their own (passing the ownership, which somebody must accept, or removing the colleagues). A person who can sign in can always do the second; a deactivated owner depends on support (Q22). The lawyer should confirm it with the other points of Q-21.
  - T5 and T6 change what is already built. Nobody has an office before T18, so nothing changes for anyone until then.
  - The code of T2 to T13 stays closed until T18. The E2E stack with the real sources, from T14, is what shows the flows working together before T18.
  - An invited client cannot decline while the office is read-only (Q18). The invitation still ends by itself after 7 days, and the office cannot send another one meanwhile.
  - Someone could use invitations to bother a person. The limits (Q11) and declining (Q6) reduce it. An office can still register again an address that declined, and several offices can write to the same person.
- **Follow-ups filed:** None.
- **Notes:**
  - An answer in section 2 that changes a rule also changes the wiki (DV-21), before the task it blocks. The two roles change the PRD (D-09, RF-CON-12, 18 and 19), SPEC-002, 010, 011 and 012, and the pages that cite D-09. The other answers change SPEC-008, 009 and 027. The owner approves that wording first, and it is published before T2.
  - This PR also corrects `m3.md` where the owner's answers changed it (Q28): who can close an account, who is told, what #11 delivers and when #320 starts.
  - #314 needs from here: the account marker (T2), the relationship writes (T4, T9, T11 and T12) and `hasFirstCheckout` (T12). #320 needs: the hook registry (T1), the lookup (T2), the closure guard and the offices hook (T4), the payer (T6) and the refund (T13). It is told about the customer rule of T12.
