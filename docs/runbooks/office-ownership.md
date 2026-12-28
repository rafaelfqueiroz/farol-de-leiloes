# Passing the ownership of an office — the operator's command

**Use when:** the support team confirmed a request to pass an office to another of its members, and the owner's account is deactivated, or the owner does not answer, or the office was left with no owner.

**Do not use it for anything else.** An owner who can sign in passes the office inside the product, and the colleague accepts there.

**Governs:** SPEC-011 BR-011-43 and BR-011-39, SPEC-009 BR-009-22, SPEC-012 BR-012-31, [ADR-006](../adr/006-database-transactions.md), SECURITY SC-15.

**Who decides:** the platform's owner decides each request when it comes. There are no fixed criteria, and this runbook gives none.

**Who does it:** only the platform's owner runs the commands. An agent may prepare each command, with `<e-mail>` in place of the address, and check the output against this runbook. It never runs one, on any database (DV-19), and it never gets a person's name or address (SC-32): give it the output with `<office>`, `<owner>` and `<new owner>` in place of the names, and check the names yourself.

## Known gaps

- **No office exists until the last PR of SPEC-011 (T18).** Until then there is nothing to run this on.
- **The people of the office get no notice** from the product: support tells both ([step 6](#6-tell-both-people)).
- The dry run shows the plan as our records have it. It does not ask Stripe.

## What the command does

`offices:pass-ownership` makes the same change as an acceptance inside the product: the person becomes the owner, and the present owner, if there is one, becomes a plain member. The office records who had it, who took it over, when, and that the operator did it.

It then releases the former owner from the plan, at Stripe and in our records:

- the renewal of a plan in effect stops, so the plan ends with the period that is paid, unless the new owner continues it;
- a scheduled change of plan is dropped, and the invoice of an upgrade that was not paid is voided;
- a checkout that is open is closed;
- every payment method is removed, so none of the former owner's can be charged again;
- the new owner's name and e-mail replace the former one's at Stripe, and the former one's phone and address go (BR-012-31).

Nothing is refunded. A renewal whose charge failed stays due.

- **Without `--confirm` it is a dry run.** It writes nothing and asks Stripe nothing. It shows what would be done, and a code.
- **With `--confirm <code>` it makes the change,** only if every line is still what the dry run showed: the names, the state of both accounts, the open request, the plan and its date, and a release that is owed. The code stands for all of them, and for the changes of the office's members since. It protects from mistakes. It is not a secret.

## Do not

- Do not confirm with a code that somebody else read. Read the dry run yourself, line by line.
- Do not run it with `docker compose run`. The output has names, and Docker would write them to the log of a new container. `exec`, below, writes them only to your screen.
- Do not paste the output into an issue, a pull request, a chat or an agent's session with the names in it (SC-32). The office's id is enough there.
- Do not run it while a deploy is in progress. The deploy replaces the container and stops the command. Nothing breaks, but you lose the output.
- Do not edit `offices`, `officeMemberships` or `subscriptions` by hand.

## Before you start

You need:

1. The **e-mail address** of the account that takes over, as support confirmed it. They must already be a member of the office, with an active account.
2. The **confirmation of the request** from support, and your decision on it.
3. The name of the office and of the present owner, as support knows them, to compare with the dry run.

## Steps

The examples use invented names: Ana owns "Azul Assessoria", and Bia (`bia@example.test`) takes it over.

### 1. Connect to the server

Who: the platform's owner.

```text
ssh deploy@<server>
cd /srv/farol
unset HISTFILE
export RELEASE_SHA="$(cat .release)"
```

`unset HISTFILE` keeps the e-mail address out of the server's shell history. The compose file refuses to run without `RELEASE_SHA`.

Check before going on: `docker compose -f compose.production.yml ps backend` shows the backend as `healthy`.

### 2. Do the dry run

Who: the platform's owner. An agent can prepare the command.

```text
docker compose -f compose.production.yml exec backend node dist/offices/pass-ownership/run.js --to bia@example.test
```

This is what `npm run offices:pass-ownership -- --to …` runs. Called directly, npm does not print the address on the screen. Use a window of at least 80 columns: a narrower one breaks the lines in other places.

```text
Dry run: nothing was changed. This is what would be done.

  Office:        64b7f0000000000000000c01, "Azul Assessoria"
  Owner now:     account deactivated, "Ana Titular"
  Takes over:    account active, "Bia Colega"
  Open request:  none
  Plan:          in effect, paid until 01/04/2099 (Brasília). Its payment method
                 is removed and its renewal stops. Any scheduled change of plan
                 or unpaid upgrade is dropped. The plan stays until that date.

Check every line. To do it, run the same command again with this at the end:

  --confirm a1b2c3d4e5
```

One more line, `[Nest] … dry run, office <id>`, is the log. It has ids only.

### 3. Check it

Who: the platform's owner, for the names. An agent can check the rest: the state of each account, the open request, the plan and the release.

A name comes last on its line, in quotes, and is shown in full. It is only what a person typed, whatever it says. What our records say, the id and the state of the account, is before it. A line that is too long goes on in rows that begin under its text, never under a label.

| Line | Check |
|---|---|
| Office | It is the office of the request. Write down its id |
| Owner now | It is the person of the request. `none` is right only for an office left with no owner. `account active` stops nothing: it is there so that you notice, and decide |
| Takes over | It is the person support confirmed. A name is what that person typed, so rely on the e-mail address you passed too |
| Open request | The present owner already asked somebody inside the product. If it is `to another member`, ask support why before going on: that request is dropped |
| Plan | What the new owner has to be told: until when it stays, that they need a card of their own to continue, and that a scheduled change of plan or an unpaid upgrade, if there is one, is dropped |
| Release | Only there when an earlier change of owner is not finished yet. This change finishes both |

**If any line is not what you expect, stop.** Nothing was changed.

### 4. Pass the ownership

Who: the platform's owner. Use the code of your own dry run.

```text
docker compose -f compose.production.yml exec backend node dist/offices/pass-ownership/run.js --to bia@example.test --confirm a1b2c3d4e5
echo "exit code: $?"
```

```text
Done: the ownership was passed.
  Office:        64b7f0000000000000000c01, "Azul Assessoria"
  Owner now:     account active, "Bia Colega"

Now removing any payment method, renewal or checkout of a former owner that is still there. This can take a few minutes.
It is safe to interrupt: the ownership stays as it is, and the platform goes on with this every 10 minutes.

Finished: no payment method of a former owner is left, and nothing more is charged to one.
```

The lines that begin with `[Nest]`, before and between these parts, are the log: `passed`, with the ids of the office and of the two memberships, and `released`, or `release still owed` with exit code 2. A line of the release itself can be there too, with the id of a subscription and a stable code. None has a name, an address or the code you typed.

| Exit code | Meaning | What to do |
|---|---|---|
| 0 | Done | Go on with step 5 |
| 1 | Refused or failed | See [When it is refused](#when-it-is-refused). After `Refused`, nothing was changed |
| 2 | The ownership passed, and a payment method, a renewal or a checkout of a former owner is still there | See [The payment method is still there](#the-payment-method-is-still-there) |

### 5. Check the result

1. Who: the platform's owner. Run step 2 again. It must answer as below, with no line that something is still being removed.

   ```text
   Nothing to pass: this account is already the owner.
     Office:        64b7f0000000000000000c01, "Azul Assessoria"
     Owner now:     account active, "Bia Colega"
   Nothing was changed.
   ```

2. Who: support, with the new owner. Inside the product, they open the office's team page, which must show them as "titular", and the plan page, which only the owner sees. No new sign-in is needed.

Neither needs the database.

### 6. Tell both people

Who: support, by e-mail. The product sends nothing.

- **The new owner:** the office is theirs, and since when; until when the plan stays; and that they must add a payment method of their own and undo the cancellation to keep it, or contract a plan again if it has ended.
- **The former owner:** they are a plain member now, their payment method was removed, and nothing more is charged to them. If their account is deactivated, they still cannot sign in.

## When it is refused

`Refused (…)` always means that nothing was changed.

| Code | Why | What to do |
|---|---|---|
| `ACCOUNT_NOT_FOUND` | No account has this address | Check the spelling with support |
| `OFFICE_MEMBER_NOT_FOUND` | The account is not a current member of an office (never was, left, was removed, or is closed), or not of the one in `--office` | Ask support for the right person. Only a member can receive the office: the command adds nobody to it |
| `OFFICE_HANDOVER_TARGET_INACTIVE` | The account that would take over is deactivated | An admin reactivates it first, if that is right; or choose another member |
| `ADMIN_ACCOUNT` | The account is an admin of the platform, which may not own an office (BR-002-21) | Choose another member |
| `CODE_OUT_OF_DATE` | Something that the dry run showed is different now: a name, the state of an account, the open request (also one that ran out), the plan or its date, a release that finished or became owed. Or a member joined, left or was removed, or the ownership passed, even if it came back. Or the code is of another person | Go back to step 2 and read it all again. Never guess a code |
| `unknown or repeated argument`, `--to is required`, `… needs a value`, `… takes …` | The command was typed wrong | Compare it with the steps. A `--confirm` with no code is refused too: it is never a dry run |

`--office <id>` is optional. An account is a member of one office at most, so it only makes the command refuse when the office is not the one you mean.

`Failed: <code>` is a fault, such as the database not answering ([health-check.md](health-check.md)). Do step 2 again: it shows who owns the office now. Then go on from there.

## The payment method is still there

Exit code 2: Stripe did not answer, or something is left there. **The ownership did pass.**

1. Run the same command again, with the same code. It answers `Nothing to pass` and `The ownership was not changed.`, and tries the removal at once. It ends with exit code 0 when it is finished.
2. If you do nothing, the platform tries again every 10 minutes, while `SUBSCRIPTIONS_RECONCILE_ENABLED` is not `false`. The command and that repair can meet: then one of them says "not finished" while the other finishes it. Try again a few minutes later.
3. If it still fails after an hour, follow [An office passed to another owner](stripe-billing.md#an-office-passed-to-another-owner). A renewal may be charged about an hour after its invoice is made, so do not leave it for the next day.

## The wrong person was made the owner

Act at once: the owner can remove members and sees the plan.

Pass the office again, from step 2, with the right person in `--to`: the former owner, if their account is active, or another member. Every change stays in the office's record.

| Comes back | Does not come back |
|---|---|
| The ownership, and all that only the owner may do | The former owner's payment method: they add it again |
| | The renewal: with a payment method there, the owner undoes the cancellation on the plan page |
| | A scheduled change of plan, an upgrade that was not paid, and an open checkout: the owner asks for them again |
| | An open request to pass the ownership |

The plan itself stays until the end of the paid period in both cases. A deactivated former owner cannot receive it back until an admin reactivates the account.

## A deactivated owner asks for deletion

An admin cannot close the account of a deactivated owner while another member's account is active: the page answers `ACCOUNT_OWNS_OFFICE_WITH_ACTIVE_MEMBER` (BR-009-22).

1. Who: support. Confirm the deletion request, as for any account, and who takes over the office.
2. Who: the platform's owner. Do steps 1 to 6 above with that member. The owner's deactivated account stops nothing.
3. Who: an admin. Close the account from its page, as [account-purge.md](account-purge.md) describes. It is no longer refused.

If no other member's account is active, there is nobody to pass the office to and the closure is not refused: do step 3 only. If a member's account is reactivated later, the office has no owner, and this runbook gives it one.
