# Backup and restore — MongoDB Atlas

**Use when:** taking a safety copy before a risky migration, restoring data after a loss or a bad migration, or running the restore drill.

**Governs:** [ADR-002](../adr/002-hosting-and-environments.md) (Backups), DEVELOPMENT.md DV-34 and AR-28/AR-29 (forward-only, expand/contract migrations), SECURITY.md SC-15 (a dump holds personal data) and SC-16 (secrets stay out of commands and files). The scripts are [`deploy/backup-dump.sh`](../../deploy/backup-dump.sh) and [`deploy/restore-check.sh`](../../deploy/restore-check.sh) (#114).

## Known gaps

- **Production runs on the Atlas free cluster until Flex is needed.** This is the owner's decision of 2026-11-11; ADR-002 still names Flex as the target. The free cluster has no backups at all, so a `mongodump` (below) is the only copy, and the policy below applies only after the upgrade.
  - **Upgrade to Flex before any of these:** real personal or payment data in production (a lost database could not be restored); storage approaching the free cluster's 512 MB; the free tier's throughput or connection limits being hit (the daily import and the scraper are the likeliest).
- **No restore drill has run yet.** Until one does, this runbook is untested and a backup is a hope, not a fact. It must run before the first external user. Until Flex, the drill runs from a `mongodump` into a temporary cluster, since there is no snapshot to restore. The scripts and the steps below are ready; the account steps are the owner's (#114).
- **There is no scheduled dump.** The free cluster has no snapshots and nothing dumps it by itself: the only copies are the ones someone takes by hand with the script below (before a risky migration, and for the drill). Until then a lost free cluster means a lost database. Schedule the dump, or move to Flex, before real data arrives.
- **The scripts have been run only against throwaway containers** (a local MongoDB and a directory standing in for R2, on Docker 29 through Rancher Desktop), never against Atlas, R2 or the VPS's own Docker. The two paths that read from `/dev/stdin` as a non-root user (`mongodump --config` and `mongosh --file`) were proven only there. The first real run is the drill; expect to fix this runbook with what it shows.
- **The R2 key lives on the owner's side, not on the server:** the scripts ask for it (hidden) at each run, so a server compromise does not expose the backups. The cost is that nothing can run unattended; a scheduled dump needs a decision on where its key lives (ADR-004).
- Flex's policy is fixed: **8 daily snapshots**, no on-demand snapshot and no point-in-time restore. Up to **24 hours of data can be lost**.
- Where Flex snapshots are stored is not verified (ADR-002).
- **Deleted personal data survives in backups until they rotate (SPEC-010 BR-010-15).** The purge job erases a closed account's data from the live database only. The legal ceiling is 30 days (`ACCOUNT_PURGE_MAX_DAYS`), so **backup retention must stay at 30 days or less** (Flex keeps 8 daily snapshots, about 8 days, which is within it; a longer-lived dump, such as the one taken before a migration, must be deleted within the ceiling too). A snapshot or dump older than a purge is replayed with the procedure in [Restore: replay the purges](#restore-replay-the-purges); a restore is not finished until it is done.

## Do not

- **Do not restore over production.** Restore into a temporary cluster, check it, and only then decide how to bring data back (a targeted copy of the lost documents, or repointing `MONGODB_URI`).
- Do not keep a dump on the server, on a laptop or in an unrestricted bucket. It holds personal data: private R2 bucket only, and delete old dumps once the migration is proven (SC-15). The scripts stream the dump straight to the bucket and write no file: run them on the VPS, never on a laptop, and never copy a dump out of the bucket.
- Do not put the connection string or R2 keys on a command line or in shell history (SC-16): the scripts read `MONGODB_URI` from `/srv/farol/env/backend.env` on the server and ask for the R2 keys and the temporary cluster's URI with a hidden prompt. Do not run them with `bash -x` (they refuse), and do not paste their output into an issue before reading it: it holds object names, sizes and counts only, and a failing tool's error lines are cut before any value (a duplicate-key error shows its index, not the key). While a script runs, the R2 key pair and the temporary cluster's URI are in the containers' environment (not on a command line), so root and `docker` group members on the server can read them with `docker inspect`; that is why they are asked for at each run and the key is scoped to one bucket. The scripts' scratch files live in a `0700` directory under `$TMPDIR` and are removed on exit, but a `kill -9` or a power cut leaves them: delete `/tmp/tmp.*` directories you did not intend.
- Do not commit dump files, connection strings or drill output containing data.
- Do not delete the temporary cluster of a drill before recording its result.

## Steps

### Before a risky migration

Atlas cannot snapshot on demand, so dump first. The dump runs on the VPS, where `MONGODB_URI` already is and the Atlas access list already allows the connection; nothing is installed on a laptop and no list entry is opened.

1. Copy the script to the server (it holds no secret): `scp deploy/backup-dump.sh admin@<vps-hostname>:/tmp/farol-backup-dump.sh`.
2. Run it as `deploy`, with a terminal so it can ask for the R2 key pair (the backup bucket's key, [drill steps 1 to 3](#restore-drill-free-cluster-no-snapshots)): `ssh -t admin@<vps-hostname> 'sudo -u deploy -H env R2_BACKUP_BUCKET=<bucket> R2_BACKUP_ACCOUNT_ID=<account id> DUMP_LABEL=pre-<migration> bash /tmp/farol-backup-dump.sh'`. Add `DRY_RUN=1` to check the settings without dumping. The bucket name and the account id are not secrets. It prints the object key, its size and the number of collections and documents, or fails and says so: a failed run leaves no object behind.
3. Run the migration ([deploy-and-rollback.md](deploy-and-rollback.md)). Keep the dump until the release is proven, then delete it from the bucket (the bucket's 30-day lifecycle rule is the backstop, not the plan).

### Restore (after a loss)

1. Stop the damage: if a migration or release caused it, roll back the code first ([deploy-and-rollback.md](deploy-and-rollback.md)).
2. In Atlas, restore the most recent good snapshot **into a new temporary cluster**, or restore the latest dump into a new, empty cluster with `deploy/restore-check.sh` (it refuses production's cluster, a cluster that is not empty and a URI that names a database; see the drill below for how it is run), never over production.
3. Check the temporary cluster: collection counts against production, the latest `jobexecutions` rows, a few known documents, and the `migrations` collection.
4. Bring back only what is needed (copy the lost documents; after copying `users` documents, also do step 7 of [Restore: replay the purges](#restore-replay-the-purges)), or, if the whole database is bad, repoint production at the new cluster: change the `MONGODB_URI` secret of the `deploy-production` environment (`gh secret set MONGODB_URI --env deploy-production`) and redeploy ([deploy-and-rollback.md](deploy-and-rollback.md), Change a setting or a secret). Tell the owner what up to 24 hours of data may be gone.
5. If personal data was lost or exposed, follow [incident-response.md](incident-response.md).

### Restore: replay the purges

**When:** any time data came back from a snapshot or a dump (a restore into a new cluster that production is repointed to, or documents copied back): accounts that were purged after that backup was taken are back with their personal data, and the law says they must stay erased (BR-010-15, LGPD).

1. Before the restored database serves requests, take from the **live (or last known) production database** the list of purged accounts, with the instants: in `mongosh` against it, `db.users.find({ purgedAt: { $exists: true } }, { _id: 1, purgedAt: 1 })`. Keep only ids and instants in a file in the private bucket or a local file you delete afterwards (SC-15); the list names no one.
2. If production is lost and cannot be read, take the list from the most recent copy of the `users` collection you have **taken after the purges** (a dump of `users` only), or, failing that, from the ids closed accounts had in the restored database: every account with `status: 'closed'` in the restored database was closed by its holder, so purge them all (step 4 does it safely for ones already purged).
3. In the restored database, for each id of the list that is still not tombstoned there (`db.users.find({ _id: { $in: <ids> }, purgedAt: { $exists: false } })`), set it closed again if the backup predates its closure (`status: 'closed'` and `closedAt` to the restore instant: the real instant is not in the restored data), so that the purge job picks it up. Do not hand-edit any other field.
4. Start the API with `ACCOUNT_PURGE_ENABLED=true` (the default): the daily job (04:10 Brasília time) purges every closed, unpurged account, oldest first (100 a run), and its alert fires if one is still there after `ACCOUNT_PURGE_ALERT_DAYS`. For a run before that, see [account-purge.md](account-purge.md#run-it-now).
5. Check as in [account-purge.md](account-purge.md#check-a-purge): the account has `purgedAt`, an `@removed.invalid` address, and no name or phone.
6. Record in the incident or restore notes that the purges were replayed, with the count (never the ids).
7. **Erase the four legacy personal fields again, whatever the migration ledger says** (SPEC-010 BR-010-06, SC-26). The ledger only says production ran `0011-erase-legacy-profile-fields`: a `users` document copied back from an older snapshot or dump brings the CPF, date of birth, sex and address back without touching the ledger, so `npm run migrate` would skip 0011 and leave them. Before the database serves requests, in `mongosh` against the database that will serve them (copied documents or a whole restore alike), run the same idempotent update the migration runs:
   ```js
   db.users.updateMany(
     { $or: [{ cpf: { $exists: true } }, { dateOfBirth: { $exists: true } }, { sex: { $exists: true } }, { address: { $exists: true } }] },
     { $unset: { cpf: '', dateOfBirth: '', sex: '', address: '' } }
   )
   ```
   Then **verify** that `db.users.countDocuments({ $or: [{ cpf: { $exists: true } }, { dateOfBirth: { $exists: true } }, { sex: { $exists: true } }, { address: { $exists: true } }] })` is `0`, and write the matched count (never the values) in the restore notes. Also run `npm run migrate` for any other pending migration (a whole restore of an older snapshot repoints production at an older ledger). Snapshots taken before 0011 hold those fields until they rotate out (the same 30-day ceiling as deleted accounts).

### Restore drill (free cluster, no snapshots)

**When:** before the first external user, then every quarter, or when production moves to Flex (then the drill restores a snapshot instead, and this section needs a rewrite). **Who:** the **owner** does the steps marked **[OWNER]**, which need their Cloudflare, Atlas or server accounts; the scripts do the rest. Nobody else creates these accounts or sees their keys.

**Where things run.** The dump runs on the production VPS and goes straight to a private R2 bucket; the restore also runs on the VPS, reading the dump from the bucket and writing into a temporary Atlas cluster. The data therefore never touches a laptop or the server's disk (SC-15), and `MONGODB_URI` never leaves the server. Both scripts run their tools in pinned containers (`mongo` for `mongodump`, `mongorestore` and `mongosh`; `rclone` for R2).

**Settings used below** (none is a secret except the keys): `<bucket>` is the backup bucket's name, `<account id>` is the Cloudflare account id (R2 overview page), `<vps-hostname>` is the server's host name (from hPanel or `hostname -f`).

#### Prepare (once)

1. **[OWNER] Create the private R2 bucket** in Cloudflare (R2, Create bucket), for example `farol-backups`. Never the same bucket as `R2_BUCKET` or `R2_PRIVATE_BUCKET`. Leave the public development URL **disabled** and add no custom domain.
2. **[OWNER] Add a lifecycle rule** to the bucket (Settings, Object lifecycle rules): delete objects **30 days** after they are created. This keeps backups inside the legal ceiling for deleted personal data (SPEC-010 BR-010-15, `ACCOUNT_PURGE_MAX_DAYS`).
3. **[OWNER] Create a key scoped to that bucket** (R2, Manage API tokens, Create API token): permission **Object Read & Write**, **Apply to specific buckets only**: the backup bucket, and a time limit (TTL) of 90 days or more if you want the key to expire. Copy the **Access Key ID** and **Secret Access Key** (shown once) into your password manager, never into an issue, a chat, the repository or GitHub secrets. The endpoint is built from the account id.
4. **Copy the scripts to the server** (they hold no secret), from a checkout of `main`: `scp deploy/backup-dump.sh admin@<vps-hostname>:/tmp/farol-backup-dump.sh` and `scp deploy/restore-check.sh admin@<vps-hostname>:/tmp/farol-restore-check.sh`. **[OWNER]** has the SSH key. They run as `deploy`, which is root-equivalent through Docker, from a world-writable `/tmp`: compare the fingerprints before running, locally with `shasum -a 256 deploy/backup-dump.sh deploy/restore-check.sh` and on the server with `ssh admin@<vps-hostname> sha256sum /tmp/farol-backup-dump.sh /tmp/farol-restore-check.sh`. They must be identical; if a file already existed or differs, remove it and copy again.

#### Take the dump

5. **[OWNER] Try it without dumping:** `ssh -t admin@<vps-hostname> 'sudo -u deploy -H env R2_BACKUP_BUCKET=<bucket> R2_BACKUP_ACCOUNT_ID=<account id> DRY_RUN=1 bash /tmp/farol-backup-dump.sh'`. It checks that the env file and its `MONGODB_URI` are readable, and prints the plan, without showing the value.
6. **[OWNER] Dump:** the same command without `DRY_RUN=1`. It asks for the key id and the secret (hidden), streams `mongodump --gzip --archive` to the bucket as `mongodb/farol-prod-<UTC time>.archive` (through `.partial`, renamed only when everything succeeded) and stores `….archive.counts` beside it (collection names and document counts). It prints `key=… bytes=… collections=… documents=…`. Write the key's timestamp and the size down. A failure leaves nothing that looks like a backup. On the free cluster the dump reads at most 512 MB, so it takes seconds to a few minutes.

#### Restore into a temporary cluster

7. **[OWNER] Create the temporary cluster in a separate Atlas project.** Atlas, Create project (for example `farol-restore-drill`, never the production project), then a **free cluster** in it, then:
   - **Region:** the same as production (São Paulo, `sa-east-1`, SECURITY.md subprocessors). The cluster receives a full copy with personal data: a cluster in another region would be an international transfer that is not listed.
   - **Database Access:** a new user with a generated password and the built-in role **Read and write to any database**.
   - **Network Access:** add the **VPS's public IP only** (`ssh admin@<vps-hostname> curl -4 -s https://ifconfig.me`); it is the same address production's access list already allows. Not `0.0.0.0/0`.
   - **Connection string:** Connect, Drivers, copy the `mongodb+srv://` string, replace `<password>`, and make sure it names **no database** (it ends in `/?` and options). Keep it in the password manager. The free tier holds 512 MB: if the dump is larger, use a paid cluster for the few hours of the drill.
8. **[OWNER] Restore and check:** `ssh -t admin@<vps-hostname> 'sudo -u deploy -H env R2_BACKUP_BUCKET=<bucket> R2_BACKUP_ACCOUNT_ID=<account id> bash /tmp/farol-restore-check.sh latest'` (or the object key of a given dump instead of `latest`). It asks, hidden, for the key pair and the temporary cluster's connection string. It **refuses** to continue when that string is production's cluster (the same address or the same Atlas cluster), when it names a database, or when the cluster already holds any collection. Then it restores the archive with `mongorestore` (stopping at the first error, never dropping anything) and prints, as counts and metadata only:
   - each collection with its restored and dumped document count, and `OK` or `DIFFERENT`;
   - the latest `jobexecutions` rows: finish time, job and status;
   - the `migrations` collection: ids and times (the last id is the last migration production ran when the dump was taken);
   - `RESULT: PASS` or `RESULT: FAIL`, the restore time, the total time and the dump's age.

   A free cluster throttles writes, so the restore can take much longer than the dump; the time is part of the result. It exits non-zero on any failure, and the temporary cluster must then be treated as partly restored.
9. **[OWNER] Read the result.** `PASS` means every collection came back with the dump's document count, and both the `jobexecutions` and the `migrations` lists are not empty. A collection with a TTL index (sessions, login attempts, account tokens) may come back with fewer documents, because they expire on the restored cluster too: the script marks that `OK (TTL: expired since the dump)`, and more documents than the dump is always a failure. It does **not** judge the lists: compare the last migration id with the newest file in `backend/src/migrations/`, and read the newest `jobexecutions` row's age (while the Caixa import is off, #108, it is a job such as the account purge, not the import). The counts compare the restore with the **dump**, taken at step 6; production keeps changing, so do not expect today's production counts to match exactly. The dump is not a point-in-time copy (a free cluster cannot take `--oplog`): collections are read one after another while the application writes, so a record added during the dump can appear without the record that refers to it. `FAIL`, a missing collection, no `jobexecutions` row, or a migration list that stops before the repository's newest migration means the backup is not good: record it and fix the cause before any user relies on it. Optionally open one auction (public data) in the Atlas data explorer; never open `users` or other client collections, and do not start the backend against the cluster for this drill.
10. A restore into a cluster that will **serve requests** needs the extra steps of [Restore: replay the purges](#restore-replay-the-purges). The drill's cluster never serves, so it does not.

#### Clean up and record

11. **[OWNER] Delete the temporary cluster, its project, its database user and its access list entry** in Atlas, the same day. If the drill failed, keep them until the failure is understood, then delete them (do not leave them overnight with personal data in them).
12. **[OWNER] Delete the dump** from the bucket (Cloudflare dashboard, select the object and its `.counts` file, delete): a drill dump is not worth keeping until the 30-day rule. Delete the copied scripts from the server (`ssh admin@<vps-hostname> rm /tmp/farol-backup-dump.sh /tmp/farol-restore-check.sh`). No local dump file ever existed; check the server's disk anyway (`df -h`).
13. **[OWNER] Keep or revoke the R2 key:** keep it for the next pre-migration dumps (it is only in your password manager), or delete the token and create a new one at the next drill.
14. **[OWNER] Record the result** as a comment on #114: the date, the dump's age and size, the restore time and the total time, `PASS` or `FAIL`, whether the counts matched, what failed or was unclear, and what you changed in this runbook. **No** connection strings, keys, object listings with data or tool output you did not read first.
15. **[OWNER] Set the reminder** for the next drill: a recurring calendar entry every 3 months (the next one on the date of this drill plus 3 months), and a board issue for it. If production moves to Flex first, the reminder becomes "restore a Flex snapshot into a temporary cluster" and this section is rewritten for snapshots.

#### Changing the scripts

The scripts are checked without any database or bucket: `backend/test/structural/backup-scripts.spec.ts` drives them with a stand-in `docker` (no secret on any command line, a failed dump leaves no object, the restore refuses production), and shellcheck must pass. Pin new tool images by digest, and bump them in a reviewed change.
