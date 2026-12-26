# Daily digest

**Use when:** somebody is about to switch the daily e-mail digest on, a digest did not arrive or arrived twice, or it has to be stopped.

**Governs:** SPEC-008 BR-008-22..28, BR-008-31..34; SECURITY SC-15, SC-30. How it works: [ARCHITECTURE.md](../guidelines/ARCHITECTURE.md), "Daily digest". E-mail itself: [email-sending.md](email-sending.md).

## Do not switch it on yet

`DIGEST_ENABLED` stays unset (off) until **all** of these are true. Only the owner switches it on.

1. The check of the digest in real Gmail and Apple Mail accounts has passed (SPEC-008 part L; [email-sending.md](email-sending.md#samples-and-the-check-in-real-mail-programs)). The owner sends the samples `digest.eml` (full) and `digest-minimal.eml` through the real sender and checks:
   - light and dark, phone and computer, in Gmail and in Apple Mail: readable, links right, nothing cut, the footer with its two links at the end;
   - in the received message's source, DKIM passes for our domain and the signature's `h=` list holds both `List-Unsubscribe` and `List-Unsubscribe-Post` (it counts only when sent through Amazon SES).
2. The privacy policy that is published says the digest is sent and names the e-mail provider (SC-30, [legal-validation.md](legal-validation.md)).
3. The e-mail quota check below passes: Amazon SES has production access, its quota fits the digests with room left for confirmation and password-recovery e-mails, and `MAIL_MAX_PER_SECOND` is set below the account's rate.
4. The daily Caixa import is running and completing ([caixa-import.md](caixa-import.md)): a digest is sent only after a completed update.
5. `UNSUBSCRIBE_SECRET` is set ([deploy-and-rollback.md](deploy-and-rollback.md)). The API refuses to start with the digest on and no secret.
6. The cost of the reads has been measured on the reference workload: one catalogue query per saved filter with alerts, per day.

The layout and the Portuguese wording (`backend/src/email/email-text.ts`) were approved by the owner on 2026-12-25 (boards E1 and E10). "Ver todos" of a saved filter's section opens the search with the filter's criteria; of the followed changes, `/favorites` (ARCHITECTURE, "Daily digest").

## Check the e-mail quota

**When:** before switching the digest on; after any `DIGEST_INCOMPLETE`; and every week while it is on. The digest shares the sender's 24-hour quota with confirmation and password-recovery e-mails: when the quota is used up, those are refused too.

**An agent can run it from start to end.** It only reads, and it reports counts only, never an address (SC-15, SC-32). The owner creates its access and hands it to the agent's environment, never in a prompt or on a command line:

- AWS credentials allowed `ses:GetAccount` and nothing else;
- a database user of its own, whose role allows `find` on `favorites`, `savedfilteralerts` and `notificationlogs` and nothing else. Never the application's connection string (SC-16);
- `gh`, to read the `deploy-production` variables. That login may be able to change them: the agent only reads.

The agent runs the two database queries below as written and no other: `notificationlogs` holds addresses. Where the owner prefers to give no database access, the owner runs steps 2 and 3 and gives the agent the two numbers.

1. **The sender's limits:**

   ```bash
   aws sesv2 get-account --region sa-east-1 --query '{production: ProductionAccessEnabled, enforcement: EnforcementStatus, quota: SendQuota.Max24HourSend, sent: SendQuota.SentLast24Hours, rate: SendQuota.MaxSendRate}'
   ```

2. **The most digests a day can send** (every account with a favorite or a filter with alerts):

   ```js
   db.favorites.aggregate([
     { $project: { userId: 1 } },
     {
       $unionWith: {
         coll: 'savedfilteralerts',
         pipeline: [{ $project: { userId: 1 } }],
       },
     },
     { $group: { _id: '$userId' } },
     { $count: 'accounts' },
   ]);
   ```

   No result means none.

3. **The other e-mails of the last 24 hours:**

   ```js
   db.notificationlogs.countDocuments({
     createdAt: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
     eventType: { $ne: 'DAILY_DIGEST' },
     success: true,
   });
   ```

4. **The rate the app is held to:** `gh variable get MAIL_MAX_PER_SECOND --env deploy-production`. Not found means the app sets no limit.

5. **Judge.** `load` = step 2 + step 3. While the digest is off, `sent` holds no digest, so use it in place of step 3 if it is larger (it also counts anything the delivery log does not).

   | Result                                                   | Meaning                             | What to do                                                           |
   | -------------------------------------------------------- | ----------------------------------- | -------------------------------------------------------------------- |
   | `production` is false, or `enforcement` is not `HEALTHY` | The sender cannot take this traffic | Keep the digest off (or switch it off). Tell the owner               |
   | `load` above `quota`                                     | Account e-mails would be refused    | Switch it off, or keep it off. The owner asks AWS for a higher quota |
   | `load` above 80% of `quota`                              | Little room left                    | Tell the owner to ask AWS for a higher quota now                     |
   | The rate variable is missing, or not below `rate`        | Refusals for sending too fast       | The owner sets it below `rate` and deploys                           |
   | None of the above                                        | Passes                              | Report the four numbers                                              |

The agent does not switch the digest, change a variable or ask AWS for anything: it reports, and those stay the owner's.

## Switching it on and off

Set `DIGEST_ENABLED` (`true` or `false`) in the `deploy-production` variables and deploy ([deploy-and-rollback.md](deploy-and-rollback.md)). There is no switch without a deploy.

- **Every time it is switched on**, the first time included, the first run sends nothing: it records what already matches and the cut-off, closes anything left pending, and e-mails start with the next completed daily update. It waits while an import is running. Nothing from before is ever sent, however short the pause.
- **Off**, a process writes once, to `digestruns` only: the note that it was (`kind: "OFF"`, the latest instant, no account data), and in the same write it clears the paging cursor of any unfinished run. It reads nothing. That note is what makes the next switch-on start fresh.
- **With the switch on, nothing is lost by a gap**: a day with no run (server down, import failed, the sender down) is told by the next digest.
- **A person's own pause is different**: nothing is kept for it ([Pauses and their limits](#pauses-and-their-limits)).
- **After 7 failed days in a row for one account** (owner, 2026-12-25), what was kept for it is dropped: from then on each attempt holds that day's news only, until one succeeds and the count starts again.
- **Rolling back to an image without the digest, and forward again, does not count as off**: that image writes no note, so it is like the server having been down, and the next digest tells what happened meanwhile. If nothing from that time should be sent, deploy once with `DIGEST_ENABLED=false`, then switch it on.

## Pauses and their limits

After a person's own pause, the digest tells what happens from then on (BR-008-24).

- **Turning a notice off drops what was still waiting to be sent for it.** If a day's digest failed and the notice is then turned off and on again, the next digest holds, of that notice, only what is dated after it was turned on. The other notice keeps what was waiting.
- **An account that may not be written to** (not active, address not confirmed, or both notices off) is not retried after a failure: its row ends `NOT_ELIGIBLE` and the next digest starts after that day.

Known limits of these rules, not yet accepted or closed (issue #363):

- A match with no date (newly collected data, or a price rise into a filter's range) can still be told as new after a pause, one that was already waiting included, when nothing was composed during the pause, or when the notice is turned on between the import and that day's digest.
- A property that started matching during a pause and changes after it can be listed in the filter's section.
- An account deactivated, or with its address unconfirmed, and back before any digest of that time was settled is told that time's news.

## A digest did not arrive

Do not copy an address, a filter name or a message into an issue, a PR or an AI tool (SC-15, SC-32). Work from counts, codes and the account id.

1. **Is it on?** The `DIGEST_ENABLED` variable of the last deploy.
2. **Did the day's update complete?** `db.importruns.findOne({ brasiliaDate: "YYYY-MM-DD" })` must have `outcome: "SUCCESS"` and an `updateCompletedAt`. Without it there is no digest that day, and the changes go in the next one.
3. **The run:** `db.digestruns.find({ day: "YYYY-MM-DD" })`: `kind` (`PRIME` sends nothing), `finishedAt`, `counts` by outcome, `resumeAt` (a pause for the sender's daily quota).
4. **The account:** `db.digestdeliveries.findOne({ userId: ObjectId("...") })`: `outcome` `EMPTY` is nothing new to tell, `NOT_ELIGIBLE` is an account that may not be written to (not active, address not confirmed, or both digest preferences off, the unsubscribe link included); `state` `RETRY` will be tried again the same day; `FAILED` gave up for the day, and the next one holds the same changes, except what was dropped because a notice was turned off meanwhile ([Pauses and their limits](#pauses-and-their-limits)).
5. **The send:** `db.notificationlogs.find({ userId: ObjectId("..."), eventType: 'DAILY_DIGEST' })`. "Sent" means the sender accepted the message, not that it arrived.
6. **Job faults:** `db.jobexecutions.find({ jobName: "daily-digest" })`; `DIGEST_GAVE_UP` means at least one account's digest was given up that day. `DIGEST_INCOMPLETE` means a day ended before its run finished (server down, the sender's daily quota, or too many accounts for what was left of the day): that run has `outcome: "INCOMPLETE"`, its `counts` say how far it got, and the accounts it did not reach get the changes in the next digest. If it repeats without an outage, check the quota and how long a run takes.

## A digest arrived twice

Expected only when the process stopped after the sender accepted the message and before the row was saved: the same content is sent again when the claim expires (10 minutes). More than that, or a repeat with no restart or database fault in the logs, is a defect: switch it off and open an issue.

## Stopping it

Set `DIGEST_ENABLED=false` and deploy. A message already handed to the sender cannot be recalled. Nothing has to be cleaned up: switching it on again starts fresh.

**Do not** delete `digestdeliveries` or `digestruns` to "resend": without the runs the next one is a first run, which sends nothing and records everything as already told; without a row the job no longer knows what that account was told.

## Known gaps

- No alert of its own: a day with no digest shows only in the collections above.
- **A very large digest is cut by Gmail** (over about 102 KB of HTML), and what is cut is the end, with the preferences and unsubscribe links; the one-click header is not affected. Measured in `backend/src/notifications/digest/templates/digest.size.spec.ts`, with today's limits (10 saved filters, 10 items a section):
  - every section full with everyday values: about 90 KB, which fits with little room;
  - the same with 100-character filter names and property values: about 147 KB, which does not fit;
  - the theoretical worst (every name and list value at its longest, with the costliest characters): about 1.2 MB.

  Do not raise `DIGEST_SECTION_LIMIT` or `SAVED_FILTERS_MAX_PER_USER`: both make it larger. Open for the owner.
- "Ver todos" opens a wider search than the filter when the stored filter holds a discount that is not 10, 20, up to 90, or a city with no state (accepted on board E4c). The pages' own fields do not produce either.
