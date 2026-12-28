# Deploy and rollback — production on the VPS

**Use when:** provisioning the production server for the first time, turning on the deploy job, changing a production setting or secret, deploying a release by hand in an emergency, or rolling back one that misbehaves.

**Governs:** DEVELOPMENT.md DV-33 (SHA-tagged images, rollback), DV-34 (migrations before new code), DV-35 (deploy and runtime secrets in the `deploy-production` environment), DV-36, SECURITY.md SC-16 and SC-17, ARCHITECTURE.md AR-28 and AR-48, [ADR-002](../adr/002-hosting-and-environments.md), [ADR-004](../adr/004-production-configuration-from-github.md). The files are in [`deploy/`](../../deploy/): `compose.production.yml`, `Caddyfile`, `setup-server.sh`, `close-ssh-login.sh`, and `render-env.sh`, `connect.sh`, `release.sh`, `check-health.sh` and `retry.sh`, which the deploy job in [`deploy.yml`](../../.github/workflows/deploy.yml) uses; `backup-dump.sh` and `restore-check.sh` are run by hand, see [backup-and-restore.md](backup-and-restore.md).

## Known gaps

- **The deploy job is on, and only while `DEPLOY_ENABLED` is `true`** ([Turn on the deploy job](#turn-on-the-deploy-job)). On a fresh server the env files exist only once a job has written them, so even the first deploy is a run of the job. The by-hand steps below are for emergencies and use the env files the last job wrote.
- **Configuration values are single-line,** without a single quote (`'`) or a backslash (`\`). The job writes them single-quoted, which Docker Compose reads literally, and refuses anything else, naming the variable ([ADR-004](../adr/004-production-configuration-from-github.md)).
- **GitHub holds every production secret,** and anyone who can change a workflow on `main` can read them (today only the owner, ADR-004). Secrets cannot be read back from GitHub; the only readable copy is on the server.
- **The job rolls back only what it deployed.** It can redeploy the previous SHA, not restore data: a failed contract migration still needs [backup-and-restore.md](backup-and-restore.md). There is no button to roll back to an older SHA either; do that by hand ([Roll back](#roll-back-dv-33)).
- **A short outage on each deploy.** There is one backend instance, stopped before its replacement starts, because the cron jobs have no lock and two instances could send a reminder twice. Caddy answers 503 with a maintenance message meanwhile.
- **Single server.** No redundancy: the host is a single point of failure against BR-003-01.
- Staging does not exist (#103); there is nothing to rehearse a deploy on.
- **No domain yet.** Until one is bought (ADR-002), production runs on the VPS's Hostinger hostname, see [Without a domain](#without-a-domain). Google sign-in stays in OAuth Testing mode (up to 100 test users), because publishing the consent screen needs a domain we own.
- **Free database tier.** Production uses the Atlas free cluster until Flex is needed, with no backups; see [backup-and-restore.md](backup-and-restore.md)'s known gaps. Take a `mongodump` before every migration until then, not only risky ones.

## Do not

- **Do not lose the Caddy `/data` volume** (`caddy_data`). It holds the certificates and the ACME account; reissuing them can hit Let's Encrypt rate limits and leave the site without HTTPS. Never run `docker compose down -v` or `docker volume rm` on it.
- Do not start Caddy before the DNS records point at the server: the certificate challenge fails and repeated failures are rate limited.
- Do not run two backend instances, and do not use `docker compose up --scale backend=2`.
- Do not use a floating tag. `RELEASE_SHA` is always a full commit SHA that exists in GHCR (DV-33).
- Do not add the server's host key with `ssh-keyscan` or `StrictHostKeyChecking=no`: that trusts whoever answers on the network. `DEPLOY_KNOWN_HOSTS` comes from the server's own key file ([Turn on the deploy job](#turn-on-the-deploy-job)).
- Do not edit `/srv/farol/.release`, `.released`, `.previous` or `.incoming` by hand, except as the steps below say: the deploy job reads them to know what to roll back to.
- **Do not edit `/srv/farol/env/*.env` on the server.** The next deploy replaces them and a rollback restores the previous set, so a hand edit is silently lost. Change the value in the `deploy-production` environment and redeploy ([Change a setting or a secret](#change-a-setting-or-a-secret)).
- Do not put a secret in `compose.production.yml`, the Caddyfile, a command line or an environment **variable** (variables are shown in logs and settings). Secrets live only in the `deploy-production` environment's secrets, and on the server in the files the job writes (SC-16, ADR-004).
- Do not run `npm run migrate` from a laptop once the server exists; the `migrate` service is the gated step (DV-34).
- Do not paste `/srv/farol/env/*.env` or container logs into an issue without checking them first (SC-15).

## Steps

### First provisioning (once)

1. **As root on the fresh Ubuntu LTS VPS, run the setup script** with two public keys, the owner's (for `admin`) and the deploy key (for `deploy`); the same key may be passed twice: `bash setup-server.sh "<admin public key>" "<deploy public key>"`. Copy `close-ssh-login.sh` to the server together with `setup-server.sh`. The script installs Docker and Compose, creates `admin` (sudo, no password, key only) and `deploy` (docker group only, no sudo), enables the firewall (SSH, 80, 443/tcp and udp) and automatic updates, and creates `/srv/farol` and `/srv/farol/env` (owned by `deploy`, mode 700), where each deploy writes the env files. **It does not close SSH:** root and password login stay open until you have proven that `admin` works. Open a second session with `ssh -i <admin key> admin@<server>` and confirm `sudo -n true` works. `sudo -v` fails here even though sudo works, because `admin` has no password and the stock `%sudo` rule also matches it. Then, from that `admin` session, run `sudo bash close-ssh-login.sh`, which closes SSH to passwords and root (it refuses to run if `admin` has no key or no sudoers file). Check that `admin` can still log in from another session. The docker group is root-equivalent, so guard the deploy key (it will live in the `deploy-production` GitHub environment, DV-35).
2. **Create the environment.** In the repository settings, Environments, create `deploy-production`, with deployment branches limited to **protected branches only** (`main`). The job also refuses any ref other than `main`. Everything below goes into this environment: environment secrets and environment variables, not repository ones (DV-35).
3. **Set the environment's secrets and variables** ([ADR-004](../adr/004-production-configuration-from-github.md)). The deploy job turns them into `caddy.env`, `frontend.env` (only `BACKEND_API_URL=http://backend:3000`, written by the job) and `backend.env` on every deploy; `NODE_ENV=production` comes from the image and `PORT=3000` is written by the job. Use the GitHub CLI as a repository admin, from your own machine:
   - **Secrets**, with `gh secret set NAME --env deploy-production`, which prompts for the value so it stays out of the shell history. Generate the two random ones in place: `openssl rand -base64 48 | gh secret set JWT_SECRET --env deploy-production` and `openssl rand -base64 48 | gh secret set LOG_HASH_SECRET --env deploy-production`.
     - Required: `MONGODB_URI` (the Atlas connection string, whose access list allows only this server's IP), `JWT_SECRET`, `LOG_HASH_SECRET`, `GOOGLE_CLIENT_SECRET`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` (step 4), `SMTP_PASS`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`.
     - Optional for now: `VERTEX_SERVICE_ACCOUNT_KEY`, the base64 of the Vertex AI service account's JSON key (with the variable `VERTEX_PROJECT_ID`). Production runs Gemini on Vertex AI only, and the deploy writes `LLM_PROVIDER=vertex` itself (#101, SC-30); until the Google Cloud setup of [vertex-ai-setup.md](vertex-ai-setup.md) is done the AI search fails closed and the backend warns at start-up.
     - Optional: `SENTRY_DSN` (without it the backend has no Sentry and logs a warning at boot).
     - Optional: `WHATSAPP_API_KEY`, unused until the WhatsApp channel (SPEC-025); leaving it unset is fine. A release from before #379 does not start without it, so keep the secret set while such a release may still be rolled back to ([Roll back](#roll-back-dv-33)).
     - Optional: `UNSUBSCRIBE_SECRET`, the key of the one-click unsubscribe links of the optional e-mails (SPEC-008), at least 32 bytes: `openssl rand -base64 48 | gh secret set UNSUBSCRIBE_SECRET --env deploy-production`. Unset, no link is built and every link is answered as invalid. The reminder e-mail and the daily digest carry one: set it before either is switched on (without it a reminder goes out with no link to stop it — the API logs one warning naming `UNSUBSCRIBE_SECRET` at start when the reminder job is on — and the API refuses to start with the digest on). **Rotating it:** first set `UNSUBSCRIBE_PREVIOUS_SECRET` to the current value, then set the new `UNSUBSCRIBE_SECRET`, and deploy: links already sent keep working while the previous one is set. Keep it as long as e-mails sent with the old key may still be opened; removing it (or both) makes those links invalid, which is what to do if a key leaked.
   - **Variables**, with `gh variable set NAME --env deploy-production --body '<value>'`.
     - Required: `SITE_DOMAIN` (`<domain>`, or `<vps-hostname>` such as `srvNNNNNNN.hstgr.cloud` until there is one, see [Without a domain](#without-a-domain)); `API_DOMAIN` (`api.<domain>` or `api.<vps-hostname>`); `FRONTEND_URL` (`https://<site-domain>`); `TRUST_PROXY_HOPS` = `1` (Caddy is one hop; without it every request looks like it comes from the proxy and throttling by origin, SC-04, breaks, on the BFF path too, see [Client address behind the BFF](#client-address-behind-the-bff). **Do not change the hop count on its own:** turning on Cloudflare's proxy also needs a Caddy change, see [Turn on Cloudflare's proxy](#turn-on-cloudflares-proxy)); `GOOGLE_CLIENT_ID`; `GOOGLE_CALLBACK_URL` (`https://<api-domain>/api/auth/google/callback`, also registered with Google); `EMAIL_FROM` (a no-reply address on the verified domain, [email-sending.md](email-sending.md)); `SMTP_HOST`; `SMTP_USER`; `SUPPORT_EMAIL` (the support team's mailbox: the address every support request is sent to, the product shows to people who cannot sign in, automatic e-mails print and the confirmation of a support request names as its `Reply-To`, SPEC-009 and SPEC-008; **no default, the boot fails without it**; the product's mailbox is `support@faroldeleiloes.com.br`, make sure somebody reads it); `CLOUDFLARE_ACCOUNT_ID`; `R2_BUCKET`; `R2_PUBLIC_URL`.
     - Optional secret `CAIXA_PROXY_URL`: an `http(s)` proxy for Caixa traffic only (see [caixa-import.md](caixa-import.md)); unset means a direct connection.
     - Optional, unset means the default documented in `backend/.env.example`: `SMTP_PORT`, `SMTP_SECURE`, `MAIL_CONFIGURATION_SET` (the Amazon SES configuration set e-mails name and are tagged under; unset, no such header is sent), `MAIL_MAX_PER_SECOND` (the most e-mails a second handed to the SMTP server, unset means no limit; when moving to Amazon SES set it to the account's SES sending rate), `VERTEX_LOCATION`, `VERTEX_SEARCH_MODEL`, `IMPORT_ENABLED`, `IMPORT_ON_START_UP`, `IMPORT_WINDOW_START`, `IMPORT_CUTOFF`, `IMPORT_MAX_ATTEMPTS`, `IMPORT_ATTEMPT_SPACING_MINUTES`, `SCRAPER_ENABLED` (the detail collection inside the import), `ENRICHMENT_DAILY_PAGES`, `ENRICHMENT_DAILY_REQUESTS`, `ENRICHMENT_CONCURRENCY`, `ENRICHMENT_MIN_PAUSE_MS`, `ENRICHMENT_MAX_STALENESS_DAYS`, `ENRICHMENT_FAILURE_BACKOFF_DAYS`, `ENRICHMENT_MAX_CONSECUTIVE_FAILURES`, `ENRICHMENT_MAX_PHOTOS`, `ENRICHMENT_MAX_PHOTO_BYTES`, `ENRICHMENT_MAX_DOCUMENT_BYTES` (the collection budget and copy limits, see [caixa-import.md](caixa-import.md)), `REMINDERS_ENABLED`, `REMINDERS_MAX_ATTEMPTS`, `SUBSCRIPTIONS_RECONCILE_ENABLED` (the daily subscription reconcile job, default true), `SUPPORT_MAIL_JOB_ENABLED` (the worker that re-sends support emails, default true, [support-mail.md](support-mail.md)), `NEIGHBORHOODS_CACHE_ENABLED`, `NEIGHBORHOODS_CACHE_TTL`, `SEARCH_MAX_TIME_MS`, `CAIXA_REQUEST_TIMEOUT_MS`, `CAIXA_MAX_DOWNLOAD_BYTES`, `IMPORT_MIN_ROW_RATIO` and `NATIONAL_HOLIDAYS` (the Caixa import settings, see [caixa-import.md](caixa-import.md)), `SAVED_FILTERS_MAX_PER_USER` (saved filters per user, default 10), `REMINDERS_MAX_PER_USER` (scheduled reminders per account, default 50), `REMINDERS_MAX_CREATED_PER_DAY` (new reminders per account in 24 hours, default 50), `SUBSCRIPTION_GRACE_DAYS` (days a lapsed office keeps working before it turns read-only, default 10), `REFUND_WINDOW_DAYS` (days after the first payment with a full refund, default 7), `AI_SEARCH_RATE_LIMIT` and `AI_SEARCH_RATE_WINDOW_MINUTES` (natural-language searches one account of an office with the advisor plan may make per window, defaults 30 and 60 minutes; #220, D-64), `AI_SEARCH_MAX_LENGTH` (the longest description a natural-language search accepts, default 500 characters; BR-006-11), `MATRICULA_LINK_RATE_LIMIT` and `MATRICULA_LINK_RATE_WINDOW_MINUTES` (matrícula links one signed-in account may ask for per window, defaults 60 and 60 minutes), `MATRICULA_LINK_ORIGIN_RATE_LIMIT` and `MATRICULA_LINK_ORIGIN_RATE_WINDOW_MINUTES` (the same per client address, defaults 60 and 60 minutes; either limit refuses with 429; SPEC-005 BR-005-28, D-65), `TERMS_ENFORCEMENT_ENABLED` (refuse the account features to an account that has not accepted the current terms and privacy policy, SPEC-010 BR-010-05; default false until the acceptance screen ships), `ACCOUNT_PURGE_ENABLED` and `DATA_EXPORT_ENABLED` (the daily job that deletes the personal data of closed accounts and the worker that builds data exports, SPEC-010, default true; see [account-purge.md](account-purge.md)), `ACCOUNT_PURGE_MAX_DAYS` (the legal ceiling between closure and deletion, default 30), `ACCOUNT_PURGE_ALERT_DAYS` (days after closure at which an unpurged account raises an error log, default 25, at most the ceiling), `EXPORT_TTL_DAYS` (days an export stays downloadable, default 7; exports need `R2_PRIVATE_BUCKET`), `DOCUMENT_RETENTION_YEARS` (whole years the documents of a closed journey are kept after its closing date, default 5, provisional until the lawyer's validation, SPEC-010 BR-010-18; see [legal-validation.md](legal-validation.md)), `DOCUMENT_RETENTION_ENABLED` (the daily job that deletes those documents, default true), `LEGAL_GATE_ENFORCED` (whether legal-analysis routes refuse until the lawyer's validation is recorded; leave it unset in production, where it is true, and set it `true` on staging), `STRIPE_BILLING_PORTAL_CONFIGURATION_ID` (the restricted Stripe Billing Portal configuration, see [stripe-billing.md](stripe-billing.md)), `LOG_LEVEL`; `R2_PRIVATE_BUCKET` (the bucket of client files, SC-18: create it with no public access, never the same as `R2_BUCKET`, and set it before SPEC-017 ships; unset, client file links are refused).
   - Check what is set with `gh secret list --env deploy-production` and `gh variable list --env deploy-production`. `preflight` lists any required name still missing, never a value.
4. **Register the Stripe webhook** in the Stripe dashboard: endpoint `https://<api-domain>/api/payments/webhook` listening to `checkout.session.completed`, `checkout.session.expired`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid` and `invoice.payment_failed` (SPEC-012), and store its signing secret with `gh secret set STRIPE_WEBHOOK_SECRET --env deploy-production`. The rest of the Stripe setup (prices and catalog, dunning that ends in cancel, the restricted billing portal) is in [stripe-billing.md](stripe-billing.md).
5. **Set the build variables.** As a repository admin on GitHub, create the **repository** variables `NEXT_PUBLIC_AUCTIONS_API_URL` (`https://<api-domain>`, no trailing slash, no `/api`) and `NEXT_PUBLIC_SITE_URL` (`https://<domain>`). Optionally `NEXT_PUBLIC_SENTRY_DSN` (public by nature); without it the browser has no Sentry. Set them before the first deploy run, which builds the images with them. Images built before the variables exist have the wrong URLs baked in, and so does any rollback to an SHA from before this step.
6. **Point DNS at the server before Caddy starts.** In Cloudflare, DNS-only (grey cloud) A/AAAA records for `<domain>`, `www.<domain>` and `api.<domain>`. Check with `dig +short <domain>` that they answer with the server's address. Without a domain there is nothing to create: check that `<vps-hostname>` and `api.<vps-hostname>` already answer with it.
7. **As `deploy`, log in to GHCR** with a read-only token (`read:packages`, created for this purpose): `docker login ghcr.io -u <github-user>`. Enter the token at the prompt, never on the command line.
8. **[Turn on the deploy job](#turn-on-the-deploy-job) and run the first deploy through it.** No deploy by hand is needed: on a fresh server, `release.sh` finds no previous SHA and deploys from scratch.

### Deploy a release

**By hand only in an emergency** (the job cannot run, or GitHub is down): the job is the normal path. These steps use the compose file, Caddyfile and env files that the last job run left in `/srv/farol`; they cannot change a setting, which only a job run delivers. Run in `/srv/farol`, as `deploy` (use `admin` with sudo only for server administration, never for deploys). Set `export RELEASE_SHA=<full commit SHA>` first, and `alias dc='docker compose -f compose.production.yml'`.

1. **Note the running SHA** (`docker inspect` of the backend image tag, or `cat .release`), so there is something to roll back to.
2. **Pull:** `dc pull frontend backend` (the `migrate` service uses the backend image).
3. **Migrate (DV-34):** `dc --profile migrate run --rm migrate`. If it exits non-zero, **stop**: the running version is untouched; fix forward or abandon the release. Before a risky migration take a `mongodump` first ([backup-and-restore.md](backup-and-restore.md)).
4. **Replace the backend, one instance only:** `dc stop backend && dc up -d backend`. Then `dc up -d frontend caddy` (a no-op when unchanged).
5. **Check health (AR-48):** wait for the container to leave `starting` (`dc ps`), then `curl -s -o /dev/null -w '%{http_code}\n' https://<api-domain>/api/health`. 200 is `ok` or `degraded` (the API is serving, see [health-check.md](health-check.md)); 503 is `down`. Also open the site and a property page.
6. **Record the release** once it is healthy, so the deploy job knows what runs: `echo "$RELEASE_SHA" > .release`.
   Then remove the older images as in [Old images on the server](#old-images-on-the-server), keeping this release and the previous one (the SHA you noted in step 1).
7. **Roll back if it fails** (below).

### The deploy job (`deploy.yml`)

Once [turned on](#turn-on-the-deploy-job), every push to `main` deploys itself after the images are published, and a `workflow_dispatch` run on `main` deploys on demand. `preflight` first checks that every deploy secret and every required runtime value is set (DV-36). The `deploy` job runs in the `deploy-production` environment, connects over SSH as `deploy` with the pinned host key, and runs the steps above through [`deploy/release.sh`](../../deploy/release.sh), which it sends over SSH on each run (the server never runs a stored copy):

1. **Render the env files on the runner** from the environment's secrets and variables ([`deploy/render-env.sh`](../../deploy/render-env.sh)), into a directory only the runner user can read, deleted at the end of the job.
2. **Check the SSH connection** ([`deploy/connect.sh`](../../deploy/connect.sh), see [The job cannot connect](#the-job-cannot-connect)), then **record the running SHA:** the backend container's image tag while it is healthy, else `/srv/farol/.release` (the last successful release).
3. **Copy this commit's `compose.production.yml` and `Caddyfile`, and the env files,** over SSH, to `/srv/farol` (the env files to `/srv/farol/env`, mode 600), keeping the running release's copies, env files included, in `/srv/farol/.previous/`. They are installed before the migration, which reads them too.
4. **Pull, then migrate (DV-34).** A failed pull or migration stops the job with the running version untouched and the previous files, env files included, put back; nothing is rolled back because nothing changed.
5. **Replace the backend (one instance), recreate any container whose env file changed (Caddy included: a reload does not re-read its environment), start frontend and Caddy, reload Caddy's configuration,** and wait up to 5 minutes for the backend's Docker health check. Once it is healthy, the SHA is written to `/srv/farol/.release` and the files to `/srv/farol/.released/`.
6. **Health check from the runner (AR-48):** `GET <NEXT_PUBLIC_AUCTIONS_API_URL>/api/health` and the site must answer 200, retried for about 2 minutes ([`deploy/check-health.sh`](../../deploy/check-health.sh)).
7. **Remove old images (best effort):** only after step 6 passed, a separate step runs `release.sh prune <this SHA> <the SHA recorded in step 2>` with its own 10-minute timeout and `continue-on-error`, so a slow cleanup, a killed step or a dropped connection shows as a warning, never fails the job and never triggers step 8 ([below](#old-images-on-the-server)).
8. **Roll back on failure after step 5** (or a dropped connection during it), **unless the release applied a contract migration** ([Contract releases](#contract-releases-ar-28)): the job restores the previous files and env files, redeploys the previous SHA without migrations (AR-28), checks health again, and **fails** with an error naming both SHAs. On the first deploy there is no previous SHA: the job fails and the site may be down; fix the cause and run the job again.

### The job cannot connect

Some GitHub runners cannot reach the server at all, so trying again on the same one does not help (#302, #321). `deploy/connect.sh` runs only `true` over SSH before "Record the running release", again at the start of the deploy and of the rollback. It retries only a connection that never opened (port not reached, name not resolved). A refused key, a changed host key or a connection cut off is not retried, and no `release.sh` command is ever repeated.

The log has one line per attempt (`SSH attempt 1 of 2 over IPv4: Connection timed out`) and, after the last one, what port 443 answered to the same runner. The connection is IPv4 only: the runners have no IPv6 route.

**What is automatic.** Only this case: the step "Check the SSH connection" gave up on a connection that never opened, so no step that changes the server has started.

1. The step makes 2 attempts on its runner, 15 s apart (about a minute). The probes of the deploy and of the rollback still make 4, with 15, 30 and 60 s pauses: their runner has connected before.
2. The job `retry` then starts a new Deploy run on `main` (`workflow_dispatch`, input `retry` 1 or 2), on new runners: at most 2 new runs, 3 runs in all ([`deploy/retry.sh`](../../deploy/retry.sh)). The failed run stays red. The new run is a separate entry in the list (`gh run list --workflow deploy.yml --limit 3`), waits for the failed one to end and builds the images again. A first failure is therefore not the end of the story: open the Deploy run list and follow the newest run to its end.
3. It starts none when `main` has moved: the newer commit has its own run. A retried run checks `main` again before it touches the server (step "This retry still deploys the newest commit") and stops if `main` moved, so an older commit is never deployed over a newer one.

**By hand**, by where the run failed. To deploy again, run the workflow on `main` (`gh workflow run deploy.yml --ref main`), which also starts the count of retries again. Re-running an old failed run (`gh run rerun <run id> --failed`) keeps its old commit: do it only while `main` is still at that commit.

1. **"Check the SSH connection", and no new run started:** the `retry` job's log says why (3 runs used up, `main` could not be read, the new run could not be started, or `main` had moved, which needs nothing if that commit's Deploy run is queued, running or done; otherwise deploy again). If the `retry` job was skipped, the failure was not a connection that never opened (a refused key, a changed host key, the step's timeout): fix that cause. Nothing on the server changed, and `main` is ahead of production. After 3 runs, check that the server is up (hPanel, `/api/health`) and that port 22 answers from your own network, write the attempt lines and the runs' times into an issue, then deploy again.
2. **"This retry still deploys the newest commit":** nothing was touched. If no newer Deploy run is queued or running, deploy again.
3. **"Record the running release"** (the connection dropped right after the check): nothing live changed. It is not retried automatically, because the step may already have written to `/srv/farol/.incoming`. Deploy again.
4. **"Deploy", at its connection check:** `release.sh` did not start and nothing is rolled back. Deploy again.
5. **"Roll back to the previous release":** a release failed and `release.sh rollback` never ran, so none of its guards did. **Do not re-run the job, and do not run the workflow again:** it can record the failed release as the one to go back to and overwrite the good files in `.previous/`. Look at the site, then run the same guarded command from a checkout of the repository, with the previous SHA from the log line `Running release: <sha>` and the failed run's SHA: `ssh deploy@<server> bash -s -- rollback <previous SHA> <failed SHA> < deploy/release.sh`, then `deploy/check-health.sh`. It waits for a deploy that is still running and refuses a contract release; if it refuses, do not roll back step by step, follow [Contract releases](#contract-releases-ar-28).

**Why it happens, as far as the run logs show (#321).** GitHub runs standard Linux runners on AWS or on Azure and chooses which; "Set up job" in the log says (`Cloud:`, `Region:`), and the workflow has no way to ask for one. Attempts of the `deploy` job, from 2026-11-14 to 2026-12-26, and how many of them could reach the server:

| Attempts | On AWS | On Azure |
|---|---|---|
| before 2026-12-14 | 6 of 6 | 84 of 84 |
| from 2026-12-14 | 0 of 6 | 53 of 56 |

- Could not reach it on AWS: runs 49793176567, 50067738876 (attempt 2), 51144114203, 51694937014, 51867724297, 52025824785. On Azure: 49544567592, 50067738876 (attempt 1), 51865176557.
- In the five of these since the step prints it (51144114203 on), HTTPS on 443 had no answer either, so it is not a rule about SSH alone. The firewall [`setup-server.sh`](../../deploy/setup-server.sh) sets up does not filter by source address.
- **Not confirmed:** what drops the traffic. The numbers point at something between AWS address ranges and the server, such as a filter in the provider's network, but some Azure runners are affected too. To narrow it further, the owner can ask Hostinger whether its network filters those ranges.

### Contract releases (AR-28)

A migration flagged `contract: true` removes or reshapes what the previous release still reads or writes, so that release's code cannot run on the data afterwards, and the migration is recorded as applied and never runs again. The deploy job therefore **never rolls back automatically past it**.

**How the job knows.** `npm run migrate` prints one line, `FAROL_CONTRACT_APPLIED <migration id>`, for each contract migration it applies in that run, right after recording it (an id only, no data; a migration applied by an earlier run prints nothing). `release.sh deploy` appends each one, **as it streams by** (not when the migration ends), as a `<sha> <id>` line to `/srv/farol/.contract-release`, so a deploy killed mid-migration (dropped SSH, step timeout) has already left its record, and only an exact marker line with a well-formed id counts. The record belongs to the database, not to one release: a release whose backend container became healthy while the record exists (before the workflow's external health check, which can still fail afterwards: the rollback is then to the previous release, unaffected) appends `<sha> known`, and the record is dropped when a later deploy starts and the last successful release (`.release`) has a line in it; until a release has succeeded it is kept, through any number of failed fix-forward deploys. The record is written before the line is echoed, and a closed stdout does not stop it or the migration. If the record cannot be written, the migration still runs to its end, then `deploy` tries to add a `capture-failed` line and exits 4; the job then skips the rollback (an unreadable record also makes `rollback` refuse). If the migrate step fails after a contract migration ran, `deploy` exits 2 (not 1), because the running version no longer fits the data, and the job goes on to the rollback step.

**One at a time.** `deploy` and `rollback` share an exclusive lock on `/srv/farol/.lock` (`flock`; it goes when the last process holding it dies). A step timeout or a dropped SSH session does not stop the script on the server, so a deploy can still be migrating when the job's rollback step starts: `deploy` refuses to start while the lock is held (exit 1, "another release operation is running"), and `rollback` waits for it up to 10 minutes (the rollback step's timeout is 29), then reads the record the deploy left and decides. If the lock is still held after the wait, `rollback` refuses (exit 3, "a deploy is still running"): look at the server (`ps`, `dc ps`, the backend logs) before doing anything.

The lock covers the script and its `docker compose run` client, **not the migrate container**: if the client dies first (SSH gone, out of memory, killed), the lock is released while the container goes on and may still apply a contract migration. So `rollback` also refuses (exit 3), and `deploy` refuses to start (exit 1), while a container of the `migrate` service of the compose project exists (`docker ps -a --filter label=com.docker.compose.service=migrate`: an exited one-off that a killed client never removed counts) or docker cannot say. And `release.sh deploy` writes the release SHA to `/srv/farol/.migrating` before the migrate run and removes it only when the run's output ended with its report kept, the migrate client did not die (status below 128) and no migrate container remains: while it exists, `rollback` refuses (exit 3), because the outcome of a migrate run is unknown; a later deploy whose own migrate run ends cleanly removes a leftover one. If `.migrating` cannot be created, `deploy` exits 1 before any data changes. There is no time limit on the migrate run (an owner decision not taken yet).

`prepare` (the job's first step) takes the lock too, without waiting, so it cannot empty `.incoming` under an orphaned deploy: it exits 1 "another release operation is running" and the job fails before touching anything. A missing `flock` or a lock file that cannot be opened is reported as such (not as a busy lock).

**Finding what holds the lock.** `fuser -v /srv/farol/.lock` (or `lsof /srv/farol/.lock`) lists the processes holding it: the `release.sh` bash and, if it died, a `docker compose run` client that outlived it. `docker ps -a --filter label=com.docker.compose.service=migrate` shows a migrate container.

**Do not kill a migrate container mid-run.** It can leave a contract migration applied but unrecorded (no `.contract-release` line) or half applied. Before deleting `/srv/farol/.migrating` or `/srv/farol/.contract-release`, check the `migrations` collection (which ids are recorded, and whether `0019-...`-style contract ids are among them), the record and the container's logs; then fix forward or restore the dump.

**Exit codes of `release.sh`.** 0 done; 1 failed before the backend was touched (also a usage error, or `deploy` while another operation runs); 2 failed after the backend was replaced, or after a contract migration ran (the data no longer suits the running version); 3 (`rollback` only) refused because a contract release is pending, a deploy is still running, a migrate container exists or `.migrating` is left; 4 (`deploy` only) the record of the contract migrations could not be written: the job does not roll back and fails loudly (fix forward or restore the dump).

**What the job does.** The rollback step calls `release.sh rollback <previous SHA> <failed SHA>`: `<previous>` is the release to redeploy, `<failed>` the one that failed (named in the message; it may be a fix-forward release with no contract migration of its own). When a record exists and has no line for the rollback target (the target predates the contract, so a failed fix-forward release is refused too; the contract release itself and any `known` release are valid targets), the script touches nothing (the files, the images and the running containers stay as they are), prints `Release <failed> failed while a contract release is pending (contract release <sha>, migrations <ids>); automatic rollback refused ...` and exits 3, and the step fails the job with an `::error::` annotation, the same way a rollback does today. A failure before the migrate step, or of a release with no contract migration, rolls back exactly as before.

**What to do (by hand).** First look at what runs: `dc ps`, `/api/health`, the backend logs. Then pick one:

1. **Fix forward (preferred).** Fix the cause, merge, and let the job deploy the new commit; the contract migration is applied already, so the new release starts on the migrated data. Running the job again on the same SHA also works when the failure was transient (the record is kept).
2. **Restore the dump.** If the data itself is wrong: stop the backend, restore the `mongodump` taken before the deploy ([backup-and-restore.md](backup-and-restore.md); it is only safe before new writes you cannot lose), then [roll back by hand](#roll-back-dv-33). Delete `/srv/farol/.contract-release`, and the row of the migration in the `migrations` collection if it must run again.

The refusal lasts until a release's backend container becomes healthy after the contract migration ran (the contract release itself, or a fix-forward one): that release becomes the rollback base and later failures roll back to it as usual. Deleting `/srv/farol/.contract-release` by hand is a last resort. Either way, write down what failed and when, and open an issue.

### Old images on the server

Every deploy pulls a new pair of images tagged by commit SHA, and each old one keeps its tag, so they pile up (111 images, about 79 GB, filled the disk to 88% on 2026-12-01). After a **successful** deploy and its external health check (never after `prepare`, a rollback or a failed deploy), the job's "Remove old images" step runs `release.sh prune`, which removes every local image of `farol-de-leiloes-frontend` and `farol-de-leiloes-backend` except two: the new release's and the previous one's (the SHA the job recorded as running before the deploy in its "Record the running release" step, the one a rollback goes to; on the first deploy there is none). The repositories are read from `compose.production.yml`, images are removed one by one by exact `repository:tag` (Caddy and any other image stay), and dangling layers are pruned. The step is separate from the deploy step on purpose: a cleanup problem (a slow `docker image rm`, a dropped SSH connection) only logs a `::warning::` or a failed, ignored step, and cannot make the job roll back a healthy release or delay the health check. A rollback always runs `dc pull` from GHCR, which holds every SHA: keeping the previous image only makes that pull fast, and removing it does not stop a rollback.

If the disk fills anyway, check `docker system df` and `df -h /`, then clean by hand, keeping the running release and the previous one. Take the running SHA from `cat /srv/farol/.release` and the previous one from the last successful deploy run's log: the "Record the running release" step prints `Running release: <sha>` (before that run's deploy). If unsure, keep only the running one: a rollback then pulls the previous image from GHCR again.

The simplest way is the script itself, from a checkout of the repository, through SSH as `deploy`, with both values validated by the script (a SHA that is not 40 lowercase hex characters is ignored, and the new one is refused):

```
ssh deploy@<server> bash -s -- prune <running full SHA> <previous full SHA> < deploy/release.sh
```

By hand on the server, as `deploy`: the first command validates both values and lists what would go (on a bad value it prints an error and no list), the second removes it. Set `keep_previous` to the same value as `keep_new` when there is no previous one:

```
cd /srv/farol
keep_new="<running full SHA>"
keep_previous="<previous full SHA>"
candidates() {
  local v
  for v in "$keep_new" "$keep_previous"; do
    [[ "$v" =~ ^[0-9a-f]{40}$ ]] || { echo "not a full SHA: $v" >&2; return 1; }
  done
  docker image ls --format '{{.Repository}}:{{.Tag}}' \
    | grep -E '^ghcr\.io/rafaelfqueiroz/farol-de-leiloes-(frontend|backend):' \
    | grep -v -e ":$keep_new\$" -e ":$keep_previous\$" -e ':<none>$'
}
candidates                                 # 1. read this list: nothing else may be in it
```

```
candidates | xargs -r -n1 docker image rm  # 2. then remove
docker image prune -f
```

Never use `docker image prune -a` or `docker system prune -a` here: they remove every image no container uses, the previous release's included, so a rollback would be slower and depend on GHCR being reachable.

Runs never overlap: a run waits for the one in progress, and a newer push replaces a run that is still waiting, a run started by the automatic retry included ([The job cannot connect](#the-job-cannot-connect)). After a failed run, write down what failed and open an issue, as for a manual rollback. To redeploy a SHA, re-run its `deploy.yml` run (a re-run reads the environment's current secrets and variables); to deploy an older SHA on purpose, follow [Roll back](#roll-back-dv-33) by hand.

### Change a setting or a secret

1. Change it in the `deploy-production` environment: `gh secret set NAME --env deploy-production` or `gh variable set NAME --env deploy-production --body '<value>'` (first provisioning step 3). This is also how a secret is rotated; revoke the old value at its provider once the new one is live.
2. Redeploy: re-run the latest successful `deploy.yml` run, or run the workflow on `main` (`gh workflow run deploy.yml --ref main`). Only the containers whose env file changed are recreated; the backend is restarted by every deploy anyway.
3. A rollback restores the env files of the release it goes back to. After a rollback that crosses a change, redeploy once the cause is fixed so the change is live again.

A **new variable** in `backend/.env.example` also needs a line in `deploy/render-env.sh` and in the `runtime-config` mapping of `deploy.yml`, in the same PR (the structural test fails until both exist), and its value set here before that PR is merged if it is required.

### Turn on the deploy job

After first provisioning steps 1 to 7. All of it is done by the owner: agents never handle the private key.

1. **Check the environment** `deploy-production` exists with deployment branches limited to protected branches (first provisioning step 2), and holds the runtime secrets and variables (step 3).
2. **Add its three deploy secrets** (environment secrets, not repository secrets, DV-35):
   - `DEPLOY_HOST`: the server's host name alone, e.g. `<vps-hostname>`; no user, no port. The job connects as `deploy` on port 22.
   - `DEPLOY_SSH_KEY`: the private key matching the deploy public key given to `setup-server.sh`, in OpenSSH format, without a passphrase. Use a key made only for this, never your own.
   - `DEPLOY_KNOWN_HOSTS`: the server's host key as a known_hosts line for exactly the name in `DEPLOY_HOST`. Read it from the server itself, in a session as `admin` that you already trust, never with `ssh-keyscan` over the network: `printf '%s %s\n' "<vps-hostname>" "$(cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub)"`. Compare its fingerprint (`ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`) with the one your own SSH client recorded.
3. **Check the repository variables** `NEXT_PUBLIC_AUCTIONS_API_URL` (`https://api.<host>`, no trailing slash, no `/api`) and `NEXT_PUBLIC_SITE_URL` (first provisioning step 5). `NEXT_PUBLIC_SENTRY_DSN` is optional; without it the browser has no Sentry.
4. **Set the repository variable `DEPLOY_ENABLED` to `true`.** From then on `preflight` fails loudly if a secret or a required variable is missing (DV-36). Unset it to stop deploying.
5. **Run the first deploy:** in Actions, Deploy, Run workflow on `main`, or `gh workflow run deploy.yml --ref main`. Watch it to the end, and check the site and a property page.
6. **On a server provisioned before [ADR-004](../adr/004-production-configuration-from-github.md),** which still has the hand-filled `/etc/farol/*.env`: once that run has succeeded, remove them as `admin`: `sudo rm /etc/farol/*.env && sudo rmdir /etc/farol`. Until then a rollback may put back a compose file that reads them.

### The contract releases (AR-28)

A contract release removes an old shape that an earlier release still read, so it changes how a deploy and a rollback go. Each migration flagged `contract: true` ([Contract releases](#contract-releases-ar-28)) is listed here, with what it changes for a deploy and a rollback; a structural test (`backend/test/structural/contract-migrations.spec.ts`) keeps this list and the flags equal.

- **SPEC-007 contract (migration `0019-spec-007-contract`).** Removes the reminders' `status`, `scheduledAt` and `channel` (and their `{ scheduledAt, status }` and `{ scheduledAt }` indexes), the reminders API's old request shape (`{ auctionId, channel, scheduledAt }` is now a 400), the saved filters' exact-name `{ userId, name }` index, and makes the full favorites list the default ([ARCHITECTURE.md §4](../guidelines/ARCHITECTURE.md#4-ownership-and-isolation)).
  - **Deploy only after** the frontend of #270 (which sends and reads the new shapes only) is live. Take a `mongodump` first (a contract migration cannot be undone by redeploying).
  - **Migrate (DV-34).** The run log has one line, counts only: `0019-spec-007-contract {"reminders":{...,"unresolved":N,...},"savedFilters":{...}}`. `unresolved` above 0 means that many reminders had no state and a status nobody knows: they are left as they were (legacy fields included) and are never sent; open an issue with the count. A run that stops with `0019: N saved filters still without nameKey or slot` or `E11000 building ...` changed nothing irreversible (both come before any reminder field is unset): fix forward and run it again (it is idempotent). **Any other failure of 0019** (a database error once it has started unsetting the reminders' legacy fields or dropping their indexes) leaves the previous release running on reminders it can no longer read, while the job reports the running version untouched (exit 1, no contract line recorded): check the backend logs for the error, then fix forward at once (0019 runs again from the start) or restore the dump.
  - **Between the migration and the new backend starting,** the running release's writes keyed on the legacy `status` find nothing to change: it shows reminders without a send time, its scheduler sends none of the contracted rows (the new backend's first run sends what fell due), an owner's reminder edit or delete fails, and a date the daily sync moved waits for the delivery to re-time it. **Do not reactivate accounts in that window** (SPEC-009 BR-009-17): the running release's cancel of the due reminders would cancel none, and the new backend would then send them late. Keep the window short.
  - **Never run 0019 again once the new backend has started** (AR-29). The runner records it as applied, so a normal deploy never does; do not delete its record from the `migrations` collection to force it. A send-in-flight row (below) that the new backend later settles reads `state: SENT, status: PENDING`, and a re-run would reconcile it back to SCHEDULED and send it again.
  - **A send in flight keeps its legacy fields.** A reminder the running release is sending at the moment of the migration (`state: SENDING`) is left with `status`, `scheduledAt` and `channel`, so that release's settle can still mark it SENT (otherwise the new backend would claim it again after its lease and mail it twice, AR-15). The new code ignores those fields; a handful of such rows is expected and harmless.
  - **Rollback past this release is not a redeploy:** the previous backend reads `status` and would show every ended reminder as pending, while its scheduler would find nothing due. Fix forward, or restore the dump taken before the migration ([backup-and-restore.md](backup-and-restore.md)) and then redeploy the previous SHA.
  - **The deploy job does not roll back automatically past it.** 0019 is flagged `contract: true`, so if the release fails after its migration ran, the rollback step refuses (exit 3, [Contract releases](#contract-releases-ar-28)) and leaves the new release as it is: fix forward and deploy again, or restore the dump and [roll back by hand](#roll-back-dv-33).

### Roll back (DV-33)

1. Set `RELEASE_SHA` to the previous SHA, put back that release's `compose.production.yml` and `Caddyfile` if they changed (the deploy job keeps them in `.previous/`; otherwise check them out at that SHA), and its env files from `.previous/env/` if they changed (`install -m 600 .previous/env/<name>.env env/`), and repeat the deploy steps 2, 4, 5 and 6. A release from before #379 does not start without `WHATSAPP_API_KEY`: going back to one, if `env/backend.env` has no such line, add it with any non-empty value before step 4 (the one hand edit of an env file allowed here; the next deploy replaces the file). If the Caddyfile changed, also run `dc exec caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile`; if `caddy.env` changed, run `dc up -d --force-recreate caddy` instead. Skip step 3: migrations are forward-only and expand/contract (AR-28), so the previous code runs on the migrated database. A contract step that already removed the old shape cannot be rolled back this way: the job refuses it ([Contract releases](#contract-releases-ar-28)), and fixing forward or restoring the dump are the only paths ([backup-and-restore.md](backup-and-restore.md)).
2. Write down what failed and when, and open an issue.

### Without a domain

Hostinger gives each VPS a hostname of the form `srvNNNNNNN.hstgr.cloud` (shown in hPanel and by `hostname -f` on the server), and every subdomain of it resolves to the same server. Use it as `<vps-hostname>` until a domain is bought:

- **Certificates work unchanged.** Caddy gets Let's Encrypt certificates for `<vps-hostname>`, `www.<vps-hostname>` and `api.<vps-hostname>`. `hstgr.cloud` is on the Public Suffix List, so Let's Encrypt's rate limits count against this hostname alone, not all of Hostinger. Do not use `sslip.io` or `nip.io` instead: they are not on the list, so their limits are shared by every user.
- **The address is Hostinger's, not ours.** It belongs to this VPS, and a rebuilt or replaced server may get a different one. Do not publish it or announce it; search engines may index it.
- **Google sign-in** stays in OAuth Testing mode, with test users added by hand in the Google Cloud console.

### Move to the domain

When the domain is bought, in this order. People are signed out once, because their session cookies belong to the old address.

1. **DNS:** create the Cloudflare records from first provisioning step 6, and wait until `dig +short` answers with the server's address.
2. **Google:** add `https://api.<domain>/api/auth/google/callback` to the OAuth client's redirect URIs (keep the old one until the move is done), and verify the domain if the consent screen is to be published.
3. **Stripe:** add a webhook endpoint for `https://api.<domain>/api/payments/webhook`, and note its new signing secret.
4. **Build variables:** set the repository variables `NEXT_PUBLIC_AUCTIONS_API_URL` and `NEXT_PUBLIC_SITE_URL` to the new addresses (first provisioning step 5).
5. **Update the GitHub values** in the `deploy-production` environment: the variables `SITE_DOMAIN`, `API_DOMAIN`, `FRONTEND_URL` and `GOOGLE_CALLBACK_URL`, and the secret `STRIPE_WEBHOOK_SECRET` (first provisioning step 3).
6. **Pause the UptimeRobot monitors** (the owner's account, [health-check.md](health-check.md#availability-probe-uptimerobot-stage-1)): once Caddy serves only the new names, the old addresses stop answering and the three monitors would raise false alerts.
7. **Deploy:** run `deploy.yml` on `main` (`gh workflow run deploy.yml --ref main`). It rebuilds the images with the new build variables, delivers the new env files and recreates Caddy, which reads the new names and gets their certificates. The job checks health on the new addresses; check `https://api.<domain>/api/health` yourself too.
8. **Update the monitors and resume them:** edit `farol-site` to `https://<domain>/`, `farol-property` to `https://<domain>/auction/<code>` (the same property) and `farol-api-health` to `https://api.<domain>/api/health`, then resume all three. Wait for the next interval: all three must read Up. A monitor left on the old address would alert, or worse keep reading Up through a redirect while the real site is down.
9. **Clean up:** remove the old Stripe endpoint and the old Google redirect URI. Optionally, redirect `<vps-hostname>` to the domain in the Caddyfile, through a reviewed change; the monitors then follow the redirect, so keep their URLs on the domain.

### Client address behind the BFF

Browser requests reach the backend by two paths: browser, Caddy, backend (the Google start and callback, on `API_DOMAIN`), and browser, Caddy, frontend (the BFF), backend (every other call, over the Docker network; the backend port is not published). Caddy discards an incoming `X-Forwarded-For` and appends the real peer, so the header the frontend receives is trustworthy. The BFF forwards that chain unchanged to the backend (`frontend/lib/forwarded-for.ts`; an entry that is not an IP address, or more than 5 entries, and nothing is forwarded), and the backend takes the client from it by `TRUST_PROXY_HOPS` alone: the BFF's own socket is the first trusted hop, so `1` behind Caddy gives the same `req.ip` on both paths, and `2` behind Cloudflare's proxy does too (the chain is `<client>, <Cloudflare edge>` on both). The hop count therefore matters for the BFF path as much as for the direct one; a value that is too low makes everyone share the BFF's address, too high lets a client pick its own. If the BFF sees no `X-Forwarded-For` it forwards none and the limits count that request under the BFF's address.

### Turn on Cloudflare's proxy

The default is DNS-only (ADR-002). Behind the proxy (orange cloud), Cloudflare is one more hop. Caddy [ignores incoming `X-Forwarded-For` from an untrusted peer](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#defaults), so `TRUST_PROXY_HOPS=2` alone makes the backend see Cloudflare's edge address, and per-origin limits (SC-04) then treat many users as one. Do these in order, while the records are still DNS-only:

1. **Update the subprocessor table and the privacy policy** (SC-30): Cloudflare would then see the site's traffic.
2. **Trust Cloudflare's ranges in Caddy, and only those.** Copy the current [IPv4](https://www.cloudflare.com/ips-v4/) and [IPv6](https://www.cloudflare.com/ips-v6/) lists into the `Caddyfile`'s existing global block, through a reviewed change. The `servers` lines go inside that block, after `log default`, which stays as it is:

   ```caddyfile
   {
   	log default {
   		# as it is today
   	}
   	servers {
   		trusted_proxies static <every Cloudflare IPv4 and IPv6 range>
   	}
   }
   ```

   Never use `private_ranges` or a wider range here: any peer listed can forge the client address. Then, as `deploy`, run `dc up -d --force-recreate caddy`.

3. **Set the variable `TRUST_PROXY_HOPS` to `2`** (`gh variable set TRUST_PROXY_HOPS --env deploy-production --body 2`), then redeploy ([Change a setting or a secret](#change-a-setting-or-a-secret)). Caddy then forwards `<client>, <Cloudflare edge>`, and two trusted hops make `req.ip` the client. A direct request still resolves to its real address, because Caddy discards the header it sent. The BFF forwards the same chain, so the hop count is right for both paths ([Client address behind the BFF](#client-address-behind-the-bff)).
4. **Turn on the proxy** in Cloudflare.
5. **Keep the ranges current.** Cloudflare's lists change, and requests from a missing range are treated as untrusted, so those users share the edge address. Check the lists when reviewing this runbook.

No endpoint reports the client address today, so this cannot be confirmed from outside. Check it with SC-04's limits once they exist.
