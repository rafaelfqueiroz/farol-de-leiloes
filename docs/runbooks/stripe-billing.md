# Stripe billing — setup, checks and what to do when a subscription looks wrong

**Use when:** setting Stripe up for the first time (or for a new account/mode), a customer says their plan is not what they paid for, a payment went through and the office did not appear, the daily reconcile job reports failures, or an office passed to another owner and the former one's card is still being removed.

**Governs:** SPEC-012 (BR-012-09, BR-012-13, BR-012-16..BR-012-21, BR-012-29, BR-012-31), [ADR-005](../adr/005-office-subscriptions-on-stripe.md), ARCHITECTURE §13, SECURITY SC-11.

## Known gaps

- **Hosting is not live yet** ([ADR-002](../adr/002-hosting-and-environments.md)) and production holds placeholder Stripe keys: nothing below has run against a real account. Run the whole [setup](#setup-owner-actions) in **test mode** first.
- **Whether Stripe accepts every plan change we send is unverified** (interval changes with `pending_if_incomplete`, a price change while a schedule is attached): see "A customer says the plan is wrong" and verify in test mode.
- **Offices do not exist until SPEC-011.** A first checkout answers `OFFICE_CREATION_UNAVAILABLE` (503) and charges nothing until that spec binds `OFFICE_PROVISIONER`. A paid checkout for an existing office needs no provisioner.
- **No alert on a failing reconcile run.** It is recorded in `jobexecutions` (`subscriptions-reconcile`, `PARTIAL_FAILURE` when some record could not be read) and logged, but nobody is paged.
- **A duplicate payment is cancelled, not refunded, by the code.** The warning "duplicates ... refund by hand" names ids; refund in the Stripe dashboard.

## Setup (owner actions)

All of it per Stripe account and per mode (test, live). Nothing here is a secret except the first two.

1. **Prices.** In Stripe, create one recurring **BRL** Price per plan (monthly or yearly). Prices are immutable at Stripe: a new price is a new plan code in the catalog and the old plan is withdrawn (subscribers keep paying the old one).
2. **Catalog.** Write a `catalog.json` (see `backend/README.md`) and run `npm run plans:upsert -- --file catalog.json` against the target database. The script reads each price from Stripe and **refuses** (`refused_price_mismatch`, exit 1, nothing written) a price that does not exist, is archived while the plan is offered, or differs in amount, interval or currency from the file. Re-run the same file after a crash: it is idempotent.
3. **Webhook.** Endpoint `https://<api-domain>/api/payments/webhook`, listening to exactly: `checkout.session.completed`, `checkout.session.expired`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`. Store the signing secret as `STRIPE_WEBHOOK_SECRET` (secret).
4. **Dunning ends in CANCEL.** Stripe Dashboard → Settings → Billing → Subscriptions and emails → *Manage failed payments*: Smart Retries on, and after the last retry **cancel the subscription** (not "mark as unpaid", not "leave as is"). The product reads `canceled` as `LAPSED` and starts the 10-day grace period; the reconcile job assumes a subscription that stops being paid ends. Check it again after any change to Stripe's billing settings.
5. **Billing Portal restricted.** Dashboard → Settings → Billing → *Customer portal* → create a configuration that allows **only** updating the payment method and viewing invoices: **no** subscription cancellation, **no** plan switching, **no** quantity change. Those go through our endpoints, which apply the upgrade/downgrade timing (BR-012-16, BR-012-17), the 7-day refund (BR-012-29) and the read-only rules. Put the configuration id (`bpc_...`) in `STRIPE_BILLING_PORTAL_CONFIGURATION_ID` (a variable, not a secret). **Required before the portal works in production**: the variable is optional for the deploy, but with `NODE_ENV=production` and no id the billing-portal route answers `BILLING_PORTAL_FAILED` (502) and logs a warning, because Stripe would otherwise use the account's default configuration, which may allow what we forbid. Outside production the default configuration is used.
6. **Refunds.** The 7-day full refund (`REFUND_WINDOW_DAYS`, default 7) is made by the API through Stripe, to the original payment method; the Stripe account must allow refunds on its payment methods. Pending the lawyer's confirmation (Q-21).
7. **Variables** (`gh variable set ... --env deploy-production`): `STRIPE_BILLING_PORTAL_CONFIGURATION_ID`, `SUBSCRIPTIONS_RECONCILE_ENABLED` (leave unset or `true`), `SUBSCRIPTION_GRACE_DAYS`, `REFUND_WINDOW_DAYS`. Secrets: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`.
8. **Migrations** `0006` and `0007` ran in the deploy's migration step (they build the unique indexes the guarantees rest on).

## The daily reconcile job

`subscriptions-reconcile` runs at 03:30 Brasília time, in the API process, under a run lock (a document of the event ledger with an expiry), so two replicas do not both run it; a run that finds the lock held logs "skipped: another instance is running it" and records nothing. In order it:

0. **Finishes the releases of former payers that are owed** ([below](#an-office-passed-to-another-owner)); one that is still owed counts as `failed`.
1. **Finishes refunds left half done**: a subscription still in effect with a refund requested or made (the money went back, or was about to) is ended at the provider and re-read (LAPSED, the grace period starts). A live claim is a cancel in progress and is left alone.
2. **Asks Stripe about checkouts that have a session and no subscription of ours after 10 minutes.** A session the buyer PAID is read through the normal sync, as if its events had arrived: the office is created, a duplicate payment is cancelled (refund it by hand). An expired session is removed; one still open after 24 hours is closed and removed. A record is **never** removed unless Stripe confirms its session expired: if Stripe cannot be reached the record stays and the run is recorded `PARTIAL_FAILURE`. The success page does the same for its own buyer when it is opened.
3. **Re-reads** every subscription with a provider id that is not lapsed (and those lapsed in the last 14 days) last synced more than 12 hours ago, oldest first, at most 200 per run. A record it cannot read is marked and sorts after the others next time.
4. **Removes** checkouts whose creation never finished (no session id) after 3 days.

- **Did it run?** `jobexecutions` rows with `jobName: "subscriptions-reconcile"`; `status: FAILED` with `errorCode: PARTIAL_FAILURE` means some item could not be handled (Stripe unreachable, a subscription deleted at Stripe); any other `errorCode` is the run failing as a whole.
- **Read the log line:** `Subscriptions reconciled: N re-read, M healed, F failed, P abandoned checkouts removed, R paid checkouts recovered, X refunds finished, Y former payers released`. `healed` is the number of records whose status was wrong: a few means a webhook was lost (check the endpoint in Stripe → Developers → Webhooks → failed deliveries); many means the endpoint is broken. `recovered` above zero means payments whose events never arrived.
- **Switch it off** with `SUBSCRIPTIONS_RECONCILE_ENABLED=false` (and redeploy); the webhook still works. **The same switch turns off the repair of the releases below**: with it off, a release that did not finish at once waits for the new owner's next request, and the former owner's card can be charged at the next renewal.
- It changes our copy, creates the office of a recovered payment, cancels a duplicate it finds (through the normal sync) and finishes a refund that was already made. For an office that changed owner it stops the renewal and removes the former owner's card. It never starts a refund and never cancels a subscription by itself otherwise.

## An office passed to another owner

The former owner stops paying at once (SPEC-012 BR-012-31, [ADR-005](../adr/005-office-subscriptions-on-stripe.md)). The change of owner itself writes `releaseOwedSince` on every subscription of the office; the platform then releases the former payer, and removes the mark last. **A release is owed while that field is there, and only then.**

The field can come back after a release has finished, with `lateRequestAt` at the same instant: a request of the former owner reached Stripe after the change, and the same release undoes it. `ownerChangedAt` still says when the office passed.

**When it is tried:** right after the change, inside the product or by the [operator's command](office-ownership.md), which tries again when it is repeated with its code; before anything the new owner does that could charge; every 10 minutes (minutes 5, 15, 25...) as `subscriptions-payer-release`; and first in the daily run.

### What each step asks Stripe

| Step | What is asked | Done when a new read shows |
|---|---|---|
| 1. The renewal (plan in effect only) | Release the subscription schedule, then `cancel_at_period_end: true`; void the open invoices of a plan change (`billing_reason: subscription_update`). The open invoice of a renewal stays. Never a refund | `cancel_at_period_end` true (or canceled), no schedule, and no such invoice open |
| 2. An open checkout | Expire the Checkout session, then remove our record. One that was paid at that moment is read as a normal payment and goes to step 1 | The session is `expired` |
| 3. The card | On every customer the office's subscriptions have: detach every payment method, whatever its date; clear a default that still points to one; put the present owner's name, e-mail and account id on the customer, with no phone, address or shipping | No payment method, no such default, and the present owner |
| 4. Our record | Nothing at Stripe: `payerAccountId` and `releaseOwedSince` go. It waits while a checkout of the office is still owed | |

### Find one that keeps failing

- **`jobexecutions`**, `jobName: "subscriptions-payer-release"`: `PARTIAL_FAILURE` every 10 minutes means that at least one is still owed. No row means that nothing was owed. The daily `subscriptions-reconcile` is `PARTIAL_FAILURE` too.
- **The log:** `Subscription <id>: the release of the former payer is not finished: <code>`. A warning during the first hour, and then an **error** at each try, with `Owed since`. With `SENTRY_DSN` set, Sentry also gets `PayerReleaseOverdueError`. Nobody is paged.
- **The records:** `subscriptions` with `releaseOwedSince`. `releaseFailedAt` is when it last failed; the repair takes 100 offices at a time, those that failed last after the others. `stripeSubscriptionId` and `stripeCustomerId` are what to look for in Stripe.

| Code | What it means | What to do |
|---|---|---|
| A Stripe or network code | Stripe refused or did not answer | Check Stripe's status and the key. A restricted key (`rk_...`) needs write access to Customers, Payment Methods, Subscriptions, Subscription Schedules, Invoices and Checkout Sessions. The release reads no charge and no payment |
| `CHECKOUT_UNDER_WAY` | The former owner's checkout is being created, or its first payment is being decided | Wait: it ends in minutes, or in about a day for a payment that waits for the buyer |
| `CHECKOUT_NOT_CLOSED`, `CHECKOUT_NOT_READ` | The session did not expire, or the payment made in it could not be read yet | Look at the session in Stripe; expire it there |
| `LEGACY_SOURCE` | The customer has a card of the old kind (a *source*), which our code never makes and does not remove | Remove it by hand (below) |
| `NOT_CONFIRMED` | Stripe accepted the calls and a new read still shows something left | Do by hand what is left (below) |

### Finish it by hand

**About one hour after a renewal invoice is made, Stripe charges it**, so do it before the end of the paid period. In the Stripe dashboard, for the customer in `stripeCustomerId` (old subscriptions of the office may have another one: do the same there):

1. **Payment methods:** look first that the record still has `releaseOwedSince`, and then remove **every** one, whatever its date. This alone makes it impossible to charge the former owner. While the field is there the new owner cannot add a card, so none of them is theirs. **Once the field is gone, remove none:** any card is the new owner's. (When the field came back, a card that the new owner had added and not used yet goes too, and they add it again.)
2. **The subscription:** cancel its schedule without cancelling the subscription (*release*), then *Cancel subscription* → *at the end of the current period*. **No refund**, also inside the first 7 days. Void an open invoice of a plan change; leave the one of a renewal.
3. **The customer:** put the present owner's name and e-mail, set the metadata `userId` to their account id, and remove phone, address and shipping.
4. **Do not edit our record.** The next run (10 minutes) finds nothing left to do, and removes the mark by itself.

If the former owner **was** charged after the change, refund that invoice by hand in the dashboard, and tell them.

### The new owner's side

**While the plan is in effect,** `paymentMethodRequired` in `GET /api/office/subscription` says that the owner must add a card. They add it in the billing portal and undo the cancellation, and are then stored as the payer.

**When the plan has ended** (`LAPSED`), `paymentMethodRequired` is false, because no card continues it: the new owner contracts a plan again, in a new checkout, and pays there with their own card.

`PAYMENT_METHOD_REQUIRED` (409) means that Stripe shows no payment method on the customer. `PAYER_RELEASE_PENDING` (409) means that the release is still owed. Neither charges or changes anything.

### Confirm in test mode before offices open

Stripe's documentation does not say these. The code is safe either way, except where noted.

- A **refund** of a charge reaches a card that was detached since. If not, a refund inside the 7 days after the office passed has to be made by hand.
- What the subscription's and the customer's **default** say after the card is detached. The code clears a default that still names it.
- Whether a card added in the **portal** becomes the customer's default. The code makes it the default when the new owner continues the plan. Until then, a renewal invoice or a failed charge can only use it if Stripe made it a default.
- **`cancel_at_period_end` right after the release of a schedule** is accepted.
- **Cancelling in the period after a downgrade took effect:** the schedule is still attached, with no change ahead. The cancel releases it and then stops the renewal; the plan ends with that period, on the lower price, and nothing more is charged.
- **Undo, cancel and undo again within one minute:** all three reach Stripe, and the subscription renews. The same for cancel, undo and cancel again: it ends with the period.
- What **voiding the invoice of an upgrade that was not paid** (`pending_if_incomplete`) does to the pending change of price. It must drop it: the plan keeps its price, and nothing is charged for the change.
- How long a **page of the billing portal** works after it was opened, and what it still allows. We cannot take it back, so for that time a former owner with one open sees the customer's cards and invoices, and can add or remove a card or pay an open invoice.

## A customer says the plan is wrong

1. **They paid and have no office / no plan.** The checkout success page shows "awaiting payment confirmation" until the provider's confirmation is processed. Stripe Dashboard → Developers → Webhooks → the endpoint: failed deliveries are retried for about 3 days. A delivery answering 503 `WEBHOOK_BUSY` is retried; 5xx on `checkout.session.completed` for a first subscription usually means `OFFICE_PROVISIONER` is not bound yet (SPEC-011). Once the endpoint is healthy the event processes by itself; otherwise the next reconcile run re-reads the subscription (the record carries the ref in the provider subscription's metadata). **Do not** edit `subscriptions` by hand: the provider is the source of truth, and the next sync would overwrite it.
2. **They upgraded and the limit did not rise, or the change was refused (`CHANGE_PLAN_FAILED`).** The upgrade is billed immediately but takes effect when the prorated invoice is **paid** (`pending_if_incomplete`). If the invoice failed, the plan stays as it was; the customer updates the card (billing portal) and tries again. `CHANGE_PLAN_FAILED` means Stripe rejected the change and nothing was changed (a scheduled downgrade is kept): **verify in Stripe test mode** that an upgrade works across billing intervals (monthly to yearly) with `pending_if_incomplete`, and on a subscription that still has a downgrade schedule attached; a combination Stripe refuses has to be offered another way before launch.
3. **They cancelled within 7 days and were not refunded.** Cancelling the office's *first* paid subscription inside the window refunds in full: check `refundedAt` on the record and the refunds in Stripe (idempotency key `refund:<subscription ref>:<invoice id>`, one per paid invoice). Not eligible: a later subscription of an office that already paid for one (a first subscription that was free, with a 100% coupon, does not count), a request made exactly 7 days or more after the first confirmed payment (a request accepted inside the window and retried later still completes), or already refunded.
4. **Two subscriptions for one office.** The code keeps the one paid first and cancels the other at Stripe (a warning names both ids). **Refund the cancelled one by hand** in the dashboard.
5. **A refund is half done** (refund made, subscription still active). The next reconcile run finishes it, or ask the owner of the office to press cancel again: the retry reads the provider's own refunded amounts, finds nothing left to refund and only records it and ends the subscription. An owner who gets "already cancelling" (`CANCEL_IN_PROGRESS`) should wait a few minutes: a claim whose holder died expires after 5 minutes.
6. **The refund covers more than the first charge.** "A full refund" is every paid invoice of the first subscription, so an upgrade paid inside the 7 days is refunded with it; an unpaid proration invoice is voided. Check the invoices in the Stripe dashboard (keys `refund:<subscription ref>:<invoice id>`).

## A customer says the plan page shows a wrong amount or no history

- **The amount an upgrade will charge** (`POST /api/office/subscription/change-preview`) is Stripe's own upcoming-invoice figure for the same `always_invoice` proration the change uses, read at that moment (and reused for 10 seconds per subscription and plan, so a figure shown a few seconds ago can be the same one): the quote pins the proration date, the confirmation uses the same date, and it is good for 2 minutes; if the subscription renewed or the figure moved in between, the change answers `QUOTE_STALE` (409) and charges nothing, and the page asks again; an annual switch shows the new price minus the credit for the unused time. `CHANGE_PREVIEW_FAILED` (502) means Stripe could not compute it: nothing was changed; if it persists, check Stripe's status and that the target price is active.
- **The billing history** (`GET /api/office/subscription/invoices`) shows the newest 100 invoices of the Stripe customer (six a page, cached 30 s per customer); older ones are in Stripe or in the billing portal. `BILLING_HISTORY_UNAVAILABLE` (502) means Stripe could not be read; the plan page itself does not depend on it. A refunded first subscription shows its invoices with the amounts charged, not the refund.
- **A scheduled change shows "Desfazer mudança"**: it is the owner choosing the plan already in effect, which releases the subscription schedule at Stripe. If a schedule exists at Stripe that the page does not show, the next sync (webhook or daily job) reads it.

## What not to do

- Do not change a subscription's plan, status or dates in the Stripe dashboard to "fix" it unless you also expect the next sync to follow it: the dashboard is the provider, and the product will reflect whatever it says.
- Do not delete the webhook endpoint to "stop" retries: a confirmed payment would then wait for the daily reconcile run.
- Do not paste a customer's name, e-mail or card details into an issue or a log (SC-32): use the subscription ref and the office id.
