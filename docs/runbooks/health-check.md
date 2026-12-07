# Health check — reading `GET /api/health`

**Use when:** the container is reported unhealthy, the availability probe alerts, a deploy health check fails, or someone asks whether the auction data is current.

**Governs:** ARCHITECTURE.md AR-48 (the endpoint), AR-03 (every job run is recorded), SPEC-003 BR-003-02 (the availability probe), [ADR-002](../adr/002-hosting-and-environments.md) (Availability probe), SECURITY.md SC-30 (UptimeRobot is a listed subprocessor).

## Known gaps

- **The availability probe is stage 1 only, and it exists only after the owner has set it up** ([Availability probe](#availability-probe-uptimerobot-stage-1), #115): until the checklist there is done, nothing outside the VPS watches it. The backend image's Docker `HEALTHCHECK` uses this endpoint, and so does the deploy job in `deploy.yml` (from outside, through Caddy, with `deploy/check-health.sh`) once `DEPLOY_ENABLED` is set ([deploy-and-rollback.md](deploy-and-rollback.md)).
- **No alerting on `degraded`.** The container stays healthy while the import is failed or stale (only `down` answers 503), so a degraded import is noticed only by someone reading the endpoint, or by a probe that checks the body. The stage 1 probe checks the status code only, on purpose, while the import is off (#108).
- Only the Caixa import is reported. The detail collection is part of the import run (its block or failures are in the Import Run, not here: a blocked collection alerts the admins but does not turn health red) and the reminders job records its runs (`jobexecutions`) but does not appear here.

## What the body means

```json
{
  "status": "degraded",
  "database": { "status": "up" },
  "lastImport": { "status": "FAILED", "finishedAt": "2026-01-15T09:00:00.000Z", "ageHours": 3, "stale": false }
}
```

| Field | Values | Meaning |
|---|---|---|
| `status` | `ok` | Database up, and the last import succeeded within 32 h. HTTP 200. |
| | `degraded` | Database up, but the auction data may be out of date: the last import **failed**, is **stale** or **never** ran. HTTP 200: the API still serves. |
| | `down` | MongoDB is unreachable: not connected, a ping slower than 2 s, or the read failed. HTTP **503**: the container is unhealthy. |
| `database.status` | `up` / `down` | Connection state plus `ping` with a 2 s timeout. The reason is never in the body. |
| `lastImport.status` | `SUCCESS` / `FAILED` / `NEVER` | The latest `auctions-import` run in `jobexecutions`, in **any** run mode (daily `AUTO` or startup `MANUAL`). A row written before #36 has no status and reads as `SUCCESS`. With the database down it reads `NEVER`: there was nothing to read. |
| `lastImport.finishedAt` | ISO time / `null` | When that run finished. |
| `lastImport.ageHours` | number / `null` | Hours since it finished, two decimals. |
| `lastImport.stale` | boolean | `true` past **32 h** (`IMPORT_STALE_AFTER_HOURS`: one record a day between the import window start and cutoff, 06:00-12:00 Brasília by default, so up to 30 h apart, plus 2 h), or when the import never ran. |

What each import outcome records here: `SUCCESS` when the daily update completed (list applied, collection pass ended), and also for a `NO_UPDATE` day (a weekend or holiday with no new list: the pipeline did its job and there was nothing to publish), so quiet days never make the report red. `FAILED`, with the code of the day, for `FAILED` (`LIST_BLOCKED`, `LIST_UNREACHABLE`, `APPLY_FAILED`, `NO_ATTEMPT`), `REJECTED_LIST` (`LIST_REJECTED`) and `NO_NEW_LIST` (a business day).

The body never holds error details, versions or host names. A failed run's stable code (`errorCode`, an error class or a `DomainError` code, never a message) is in its `jobexecutions` row only.

## Availability probe (UptimeRobot, stage 1)

[ADR-002](../adr/002-hosting-and-environments.md) chose a two-stage probe. **Stage 1** is UptimeRobot's free plan, for the client's first look; **stage 2**, Checkly API checks every minute that include sign-in, comes before the first paying user, with its own prerequisites (SC-04 rule for the probe's logins, a probe account, a property page that does not expire, the half-budget alert of BR-003-04). The probe lives only in UptimeRobot's dashboard, in the owner's account: nothing in the repository configures it, so a URL that changes must be changed there ([Move to the domain](deploy-and-rollback.md#move-to-the-domain)).

### The three monitors

All three are "HTTP(s)" monitors with a **5-minute interval** (the free plan's minimum), run from outside the VPS, and never sign in or send a cookie, a token or a personal value (SC-15, SC-30). UptimeRobot counts a 2xx or 3xx answer as up and a 4xx or 5xx as down.

| Name | URL | Up means | A down alert means |
|---|---|---|---|
| `farol-site` | `https://<vps-hostname>/` | The landing page answers 200: Caddy, TLS and the frontend are up (it does not touch the backend: the next monitor does) | Caddy, the frontend container, TLS or the server itself is down |
| `farol-property` | `https://<vps-hostname>/auction/<code>` | A property page renders (200): the frontend **and** the backend and database behind it answer | The property left the list or its page changed (see [the property page](#the-property-page)), or the backend or database is down |
| `farol-api-health` | `https://api.<vps-hostname>/api/health` | The API answers **200** (`ok` or `degraded`) | `down` (503, MongoDB unreachable), or the backend, Caddy or the server is down |

Until a domain exists `<vps-hostname>` is the server's Hostinger name (`srvNNNNNNN.hstgr.cloud`, from hPanel or `hostname -f`; it is not written here on purpose, see [Without a domain](deploy-and-rollback.md#without-a-domain)); you type the real value into UptimeRobot. [Move to the domain](deploy-and-rollback.md#move-to-the-domain) replaces it.

### Who is alerted

The owner, by **email only**, to the address given when the account was created. The free plan includes email alerts and no SMS or voice credits (UptimeRobot's pricing page, read 2026-12-06), so there is no pager: an outage at night is noticed when the owner reads the mail. Nobody else is alerted. Add a second contact only if the plan allows it; the number is not verified. A deploy replaces the single backend (ADR-002) and can raise a down alert and its recovery within minutes: check the [deploy run](../../.github/workflows/deploy.yml) before treating that as an incident.

### `degraded` does not alert

`GET /api/health` answers 200 for `ok` and for `degraded`, and the probe checks the status code only. **The Caixa import is off (#108), so `lastImport` reads `NEVER` and the endpoint reports `degraded` all the time:** a keyword monitor on `ok` or on `degraded` would alert permanently, so none exists. When the import runs again (#108), decide whether a stale or failed import should alert; if so, add a fourth, **keyword** monitor on the same URL that alerts when `"status":"degraded"` exists (keyword monitors are on the free plan). A degraded import is read with the steps below, never by restarting the container.

### Known gap against BR-003-02

As ADR-002 records it, BR-003-02 asks for a probe outside the hosting environment that is more frequent than every 5 minutes and signs in. Stage 1 does neither: a 5-minute interval, public pages only. It therefore **cannot see**: a broken sign-in or registration, the search or AI-search API behind the pages, payments, the import, the reminder job, an outage shorter than a few minutes, or a problem seen only from Brazil (the free plan's checks run from North America or Europe). It is accepted for the client's validation with fake data and closes with stage 2, before the first paying user. BR-003-02 itself is not amended.

### The property page

`farol-property` stops proving much when that auction leaves Caixa's list: the import marks it unavailable and keeps it (BR-004-17, BR-005-23, #120), so its page still answers 200 with its last known data, but it no longer shows an open auction. Choose one that will stay for months, and **do not write its code anywhere in the repository** (it will expire). To choose it, as a visitor:

1. Open the search page and sort by the auction date (the default order, nearest first, puts the undated properties last).
2. Go to the **last page of results that still have a date**, and take a property whose date is the farthest away, at least two months from today. Avoid one with no date, which can be a listing about to disappear.
3. Open its page `/auction/<code>` in a private window (not signed in): it must render fully and answer 200.
4. Put its code in the monitor's URL, and note in #115 which date it was chosen for. When that date is near, or the monitor alerts with the page gone (a 404), choose another. Replace the choice during the Caixa work (#108), and with stage 2 by a page that does not expire.

### Set it up (owner checklist, #115)

Agents do not create accounts: every step is the **owner's**.

1. **Create the account** at uptimerobot.com on the free plan, with the alert email. Re-read its terms of service and fair-use policy first and confirm that the free plan may be used for a commercial product: they said so on 2026-12-06 (SECURITY.md, subprocessors), but plans change. Use a password from your password manager, turn on two-factor sign-in if it is offered, and enter no card. Note the date you accepted the terms.
2. **Choose the property page** as above. Check in a private window that it opens.
3. **Add the three monitors** (Dashboard, Add New Monitor): type **HTTP(s)**, the friendly names and URLs of the table, interval **5 minutes**, alert contact: your email ticked. Leave the advanced options alone: no authentication, no custom headers, no cookies.
4. **Check that all three read Up** after the first interval. Open the health URL in a browser as well: it answers 200 with `{"status":…}`.
5. **Test the alert path without touching production:** add a fourth, temporary monitor on `https://<vps-hostname>/nao-existe-alerta` (a page that answers 404, so UptimeRobot sees it as down). Within about 5 minutes you must receive a down email; then delete the temporary monitor. If the dashboard offers a "test notification" for the contact, that is also fine. Check the spam folder if nothing arrives, and mark the sender as safe.
6. **Forced failure, out of hours** (for example 02:00 Brasília time, with nobody using the product): on the server, as `deploy`, in `/srv/farol`, `export RELEASE_SHA="$(cat .release)"` (the compose file refuses to run without it), then stop the frontend with `docker compose -f compose.production.yml stop frontend`. Within about 10 minutes `farol-site` and `farol-property` must alert **down** while `farol-api-health` stays up. Start it again with `docker compose -f compose.production.yml start frontend` (same shell), and confirm you receive the **recovery** emails. Write down the times of the stop, each alert and each recovery. Do not stop the backend or the database for this test.
7. **Record the result** as a comment on #115: the date, the page chosen and its auction date, how long each alert and recovery took, and anything unexpected. No keys or account details.
8. **Ask UptimeRobot for its data-processing agreement** if you want one on file (the DPA is on its site and available on request; whether it covers free accounts is not stated), and tell the lawyer that UptimeRobot is a subprocessor that receives no users' personal data, so the next privacy policy outline can name it ([SECURITY.md](../guidelines/SECURITY.md), subprocessors).
9. **Put two reminders in your calendar:** check the property monitor monthly and when its auction date is near; and the stage 2 probe (Checkly) before the first paying user.

### When an alert arrives

1. Which monitors? **All three:** the server or Caddy (hPanel, then `ssh` and `docker compose ps`; [deploy-and-rollback.md](deploy-and-rollback.md)), or a deploy or reboot in progress. **Site and property, not the API:** the frontend container. **API only:** the backend or the database: read `/api/health` with the steps below. **Property only:** the auction was probably removed: open the page, choose another and edit the monitor.
2. A recovery email closes it. Write down what happened in an issue if it was not a deploy.

## Do not

- Do not restart the container because the status is `degraded`: the API is serving. A restart re-runs nothing unless `IMPORT_ON_START_UP=true`, and hides the logs of the failed run on hosts that do not keep them.
- Do not run the import by hand against production from a laptop, or edit `jobexecutions` to make the endpoint read `ok`. The record is the evidence of what happened (AR-03).
- Do not paste log lines into a public issue without checking them first. They should carry no personal data (SC-15), but a line that does is an incident (incident-response.md).

## Steps

1. **Read the endpoint.** `curl -s https://<api-host>/api/health`, or from inside the container: `node -e "fetch('http://127.0.0.1:3000/api/health').then(r => r.text()).then(t => process.stdout.write(t))"`.
2. **`down`** — the API logs `Database unreachable: health reports down` at each failing check, and the probe's own request line at error level. MongoDB first: is the cluster up (Atlas status), did its credentials or network access change, is `MONGODB_URI` the expected one? Once the database answers, the endpoint returns `ok` or `degraded` by itself, with no restart.
3. **`degraded` and `lastImport.status` is `FAILED`** — find the run's lines: the import logs with `"jobName":"auctions-import"`, and every line of one run shares its `correlationId`. Look for the `Failed import: <code>` line (the stable code, never the message), the `errorCode` of the run's `jobexecutions` row, and the run's event in Sentry, tagged `jobName: auctions-import`. Typical causes: a list rejected, not new on a business day, Caixa blocking or unreachable, or the list not applicable (`errorCode` `LIST_REJECTED`, `NO_NEW_LIST`, `LIST_BLOCKED`, `LIST_UNREACHABLE` or `APPLY_FAILED`, with the day's reasons in `importruns`, see [caixa-import.md](caixa-import.md)); Caixa unreachable or answering a bot-protection page (SPEC-004), a CSV layout change the parser refuses. The next day's window (06:00 Brasília by default) retries on its own: a failed run does not count as "ran recently".
4. **`degraded` and `stale` is `true` with `SUCCESS`** — a daily run did not happen. Check `IMPORT_ENABLED` is not `false`, that the process was running during the window (06:00-12:00 Brasília by default; a restart loop or a stopped container skips the ticks; a business day nobody attempted by the cutoff is recorded `FAILED` `NO_ATTEMPT` at the first tick after it, and alerts), and the boot lines of `AuctionsImporter`.
5. **`degraded` and `NEVER`** — a new or empty database: no import was ever recorded. Expected right after a first deploy until the first run of the window, or set `IMPORT_ON_START_UP=true` for one boot.
6. **Faults** are also in Sentry (backend project), once `SENTRY_DSN` is set: request faults tagged with method and route, failed import runs and collection faults with `jobName`. Production logs a warning at boot when the DSN is not set.
