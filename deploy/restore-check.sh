#!/usr/bin/env bash
# Restores a dump made by backup-dump.sh into a TEMPORARY Atlas cluster and checks it (BL-001,
# #114; docs/runbooks/backup-and-restore.md, "Restore drill"). Run ON THE VPS as `deploy`, like the
# dump, so the data goes from the private bucket to the temporary cluster without touching a
# laptop or the server's disk (SC-15).
#
#   scp deploy/restore-check.sh admin@<vps-hostname>:/tmp/farol-restore-check.sh
#   ssh -t admin@<vps-hostname> sudo -u deploy -H bash /tmp/farol-restore-check.sh [latest|<object key>]
#
# It NEVER touches production: it refuses to run when the temporary cluster's URI is production's
# (the same URI, or the same Atlas cluster by host), when the URI names a database, and when the
# target cluster already holds any collection. The temporary cluster's URI is asked for hidden (or
# read from DRILL_MONGODB_URI), never taken as an argument (SC-16).
#
# Reports, as counts and metadata only (never a document's content):
#   - the age of the dump, and the collections with their restored and dumped document counts;
#   - the latest `jobexecutions` rows: job name, status and finish time;
#   - the `migrations` collection: ids and application times;
#   - the restore time and the total time.
# Exits non-zero when anything fails or a count differs from the dump's.
#
# Configuration, from the environment (the same R2_BACKUP_* as backup-dump.sh, plus):
#   DRILL_MONGODB_URI   the temporary cluster's connection string, with no database in the path
#   BACKEND_ENV_FILE    default /srv/farol/env/backend.env (only to recognise production's cluster)
#   MONGO_TOOLS_IMAGE, RCLONE_IMAGE   as in backup-dump.sh
#   DRY_RUN=1           runs every check that needs no network and prints the plan
set -euo pipefail
umask 077

case "$-" in *x*) echo "Refusing to run with xtrace on: it would print secrets." >&2; exit 1 ;; esac

readonly BACKEND_ENV_FILE="${BACKEND_ENV_FILE:-/srv/farol/env/backend.env}"
readonly MONGO_TOOLS_IMAGE="${MONGO_TOOLS_IMAGE:-mongo:8.0.38@sha256:9441accde1ef1963cd2c03f8b375d0e68fd0eec1ee087fb5735a4a688023e4f4}"
readonly RCLONE_IMAGE="${RCLONE_IMAGE:-rclone/rclone:1.69.3@sha256:1f497a86a6466395e62a5886613a14b7b18809543566ef9fa35fa1371a7ecc0f}"
readonly KEY_PREFIX="mongodb"

die() { printf 'restore-check: %s\n' "$*" >&2; exit 1; }
log() { printf 'restore-check: %s\n' "$*" >&2; }

# --- configuration ------------------------------------------------------------------------------
requested="${1:-latest}"
object_pattern='^(mongodb/)?farol-prod-[0-9]{8}T[0-9]{6}Z(-[a-z0-9-]+)?\.archive$'
[[ "$requested" == latest || "$requested" =~ $object_pattern ]] || die "the argument is 'latest' or an object key like mongodb/farol-prod-<UTC time>.archive."
[[ $# -le 1 ]] || die "one argument at most. The temporary cluster's URI is never an argument: use the prompt or DRILL_MONGODB_URI."

bucket="${R2_BACKUP_BUCKET:-}"
[[ "$bucket" =~ ^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$ ]] || die "set R2_BACKUP_BUCKET to the backup bucket's name."
endpoint="${R2_BACKUP_ENDPOINT:-}"
if [[ -z "$endpoint" ]]; then
  [[ "${R2_BACKUP_ACCOUNT_ID:-}" =~ ^[0-9a-f]{32}$ ]] || die "set R2_BACKUP_ACCOUNT_ID (32 hex characters) or R2_BACKUP_ENDPOINT."
  endpoint="https://${R2_BACKUP_ACCOUNT_ID}.r2.cloudflarestorage.com"
fi
endpoint_pattern='^https://[a-z0-9]{32}(\.(eu|fedramp))?\.r2\.cloudflarestorage\.com$'
[[ "$endpoint" =~ $endpoint_pattern ]] || die "the R2 endpoint must be https://<account id>.r2.cloudflarestorage.com (with .eu or .fedramp for those jurisdictions): the key pair is sent there."

# Asks for a value without echoing it, unless the environment already has it.
ask_secret() {
  local name="$1" prompt="$2" pattern="$3" value="${!1:-}"
  if [[ -z "$value" ]]; then
    [[ -t 0 && -r /dev/tty ]] || die "set $name, or run with a terminal so it can be asked for."
    read -r -s -p "$prompt: " value </dev/tty
    printf '\n' >&2
  fi
  [[ -n "$value" && "$value" =~ $pattern ]] || die "$name is empty or holds unexpected characters."
  printf -v "$name" '%s' "$value"
}

env_file_value() {
  local file="$1" name="$2" line
  line="$(grep -E "^${name}=" -- "$file" | tail -n 1)" || return 1
  line="${line#*=}"
  if [[ "$line" == \'*\' && ${#line} -ge 2 ]]; then
    line="${line:1:${#line}-2}"
  fi
  printf '%s' "$line"
}

# --- the production guard -----------------------------------------------------------------------
# The cluster identities of a URI, one per line: each host without port, lowercased, with Atlas's
# `-shard-NN-NN` / `-pri` suffix removed, and, for `*.mongodb.net`, the cluster's own label (the
# second one, `ab1cd` in `cluster0.ab1cd.mongodb.net`). Two URIs that share any line are the same
# cluster, whatever their credentials, ports or options. Prints nothing for an unparseable URI.
cluster_identities() {
  local rest="${1#*://}" hosts host label found=""
  # The userinfo ends at the LAST `@` before the query, so a password with an unescaped `/` cannot
  # hide the real host; the host list ends at the first `/` after it.
  rest="${rest%%\?*}"
  rest="${rest##*@}"
  hosts="${rest%%/*}"
  local IFS=','
  for host in $hosts; do
    host="$(printf '%s' "$host" | tr '[:upper:]' '[:lower:]')"
    host="${host%%:*}"
    host="${host%.}"
    # Anything that is not a plain DNS name (IPv6 literals, odd characters) cannot be compared
    # with production's, so it is refused rather than guessed at.
    [[ "$host" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ ]] || return 1
    host="$(printf '%s' "$host" | sed -E 's/-shard-[0-9]+-[0-9]+\./\./; s/-pri\./\./')"
    found="$found$host"$'\n'
    if [[ "$host" == *.mongodb.net ]]; then
      label="${host#*.}"
      found="${found}atlas:${label%%.*}"$'\n'
    fi
  done
  printf '%s' "$found"
}

uri_pattern='^mongodb(\+srv)?://[^[:space:]"'"'"'\]+$'
[[ -r "$BACKEND_ENV_FILE" ]] || die "cannot read $BACKEND_ENV_FILE: run as the deploy user, on the server."
production_uri="$(env_file_value "$BACKEND_ENV_FILE" MONGODB_URI)" || die "MONGODB_URI is not in $BACKEND_ENV_FILE."
[[ "$production_uri" =~ $uri_pattern ]] || die "MONGODB_URI in $BACKEND_ENV_FILE is not a plain mongodb URI (value not shown)."

ask_secret DRILL_MONGODB_URI "Temporary cluster connection string (NOT production's)" "$uri_pattern"
drill_uri="$DRILL_MONGODB_URI"

production_ids="$(cluster_identities "$production_uri")" || production_ids=""
drill_ids="$(cluster_identities "$drill_uri")" || drill_ids=""
[[ -n "$production_ids" ]] || die "could not read plain host names from production's URI (value not shown)."
[[ -n "$drill_ids" ]] || die "REFUSED: the temporary cluster's URI has a host that is not a plain DNS name, so it cannot be compared with production's."
if [[ "$drill_uri" == "$production_uri" ]] || grep -qxFf <(printf '%s\n' "$production_ids") <(printf '%s\n' "$drill_ids"); then
  die "REFUSED: the temporary cluster's URI is production's cluster. A drill never restores into production."
fi
# A database in the path would make mongorestore filter or rename namespaces; the archive carries its own.
drill_rest="${drill_uri#*://}"
drill_rest="${drill_rest%%\?*}"
drill_rest="${drill_rest##*@}"
if [[ "$drill_rest" == */* ]]; then
  drill_path="${drill_rest#*/}"
  [[ -z "$drill_path" ]] || die "the temporary cluster's URI names a database: remove it (use mongodb+srv://user:pw@host/?options)."
fi

if [[ "${DRY_RUN:-}" == 1 ]]; then
  log "dry run: the temporary cluster is not production's. Nothing is downloaded or restored."
  log "would restore '$requested' from bucket '$bucket' ($endpoint) with $MONGO_TOOLS_IMAGE and $RCLONE_IMAGE"
  exit 0
fi

command -v docker >/dev/null || die "docker is not installed or not on PATH."
ask_secret R2_BACKUP_ACCESS_KEY_ID "R2 access key id (backup bucket only)" '^[A-Za-z0-9/+=_.-]+$'
ask_secret R2_BACKUP_SECRET_ACCESS_KEY "R2 secret access key" '^[A-Za-z0-9/+=_.-]+$'
# Pulled first, so that the pull's progress is not mixed into the tools' diagnostics and a registry
# problem fails before anything is restored. The images are pinned by digest.
docker pull --quiet "$MONGO_TOOLS_IMAGE" >/dev/null || die "could not pull $MONGO_TOOLS_IMAGE."
docker pull --quiet "$RCLONE_IMAGE" >/dev/null || die "could not pull $RCLONE_IMAGE."

scratch="$(mktemp -d)"
chmod 700 "$scratch"
restore_err="$scratch/mongorestore.err"
check_err="$scratch/check.err"
rclone_err="$scratch/rclone.err"
completed=0
restore_began=0

redact() {
  local text secret password
  text="$(tail -n 15 -- "$1" 2>/dev/null || true)"
  # A tool's error can carry a document's values (a duplicate key's `dup key: { email: ... }`, a
  # validation error's details): every line is cut before the first value, and kept short (SC-15).
  text="$(printf '%s\n' "$text" | sed -E 's/dup key.*$/dup key: (value hidden)/; s/[{].*$/{ (hidden)/' | cut -c 1-300)"
  password="${drill_uri#*://}"
  password="${password%%@*}"
  password="${password#*:}"
  for secret in "$drill_uri" "$password" "$production_uri" "$R2_BACKUP_ACCESS_KEY_ID" "$R2_BACKUP_SECRET_ACCESS_KEY"; do
    if [[ -n "$secret" && ${#secret} -ge 4 ]]; then
      text="${text//"$secret"/<redacted>}"
    fi
  done
  printf '%s\n' "$text" >&2
}

cleanup() {
  local status=$?
  if [[ "$completed" -ne 1 ]]; then
    log "FAILED (exit $status)."
    if [[ "$restore_began" -eq 1 ]]; then log "The temporary cluster may hold a partial restore: delete the cluster."; fi
    local file
    for file in "$restore_err" "$check_err" "$rclone_err"; do
      if [[ -s "$file" ]]; then log "tool output (credentials masked):"; redact "$file"; fi
    done
  fi
  rm -rf -- "$scratch"
  return 0
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' HUP TERM

rclone_run() {
  RCLONE_CONFIG_R2_ACCESS_KEY_ID="$R2_BACKUP_ACCESS_KEY_ID" \
    RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="$R2_BACKUP_SECRET_ACCESS_KEY" \
    docker run --rm -i --user 65534:65534 --read-only --cap-drop ALL --security-opt no-new-privileges \
    --memory 512m --pids-limit 128 \
    -e RCLONE_CONFIG_R2_ACCESS_KEY_ID -e RCLONE_CONFIG_R2_SECRET_ACCESS_KEY \
    -e RCLONE_CONFIG_R2_TYPE=s3 -e RCLONE_CONFIG_R2_PROVIDER=Cloudflare -e RCLONE_CONFIG_R2_REGION=auto \
    -e RCLONE_CONFIG_R2_ENDPOINT="$endpoint" -e RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true \
    "$RCLONE_IMAGE" --retries 2 --low-level-retries 5 "$@"
}

# mongosh runs a script from stdin; the URI reaches it as an environment variable that the script
# reads with process.env, so it is on no command line. DUMP_COUNTS is the dump's manifest.
mongosh_script() {
  DRILL_URI="$drill_uri" DUMP_COUNTS="${dump_counts:-}" \
    docker run --rm -i --user 65534:65534 --read-only --cap-drop ALL --security-opt no-new-privileges \
    --memory 512m --pids-limit 128 --tmpfs /tmp:rw,noexec,nosuid,size=16m,mode=1777 -e HOME=/tmp \
    -e DRILL_URI -e DUMP_COUNTS --entrypoint mongosh "$MONGO_TOOLS_IMAGE" --nodb --quiet --file /dev/stdin
}

started=$SECONDS

# --- which dump -----------------------------------------------------------------------------
if [[ "$requested" == latest ]]; then
  listing="$(rclone_run lsf --files-only "r2:$bucket/$KEY_PREFIX/" 2>"$rclone_err")" || die "could not list the bucket."
  object="$(printf '%s\n' "$listing" | grep -E '^farol-prod-[0-9]{8}T[0-9]{6}Z(-[a-z0-9-]+)?\.archive$' | sort | tail -n 1 || true)"
  [[ -n "$object" ]] || die "no dump found under $KEY_PREFIX/ in the bucket."
else
  object="${requested#"$KEY_PREFIX/"}"
fi
key="$KEY_PREFIX/$object"

stamp="${object#farol-prod-}"
stamp="${stamp%%[!0-9TZ]*}"
dump_epoch=""
if dump_epoch="$(date -u -d "${stamp:0:4}-${stamp:4:2}-${stamp:6:2} ${stamp:9:2}:${stamp:11:2}:${stamp:13:2} UTC" +%s 2>/dev/null)" ||
  dump_epoch="$(date -u -j -f '%Y%m%dT%H%M%SZ' "$stamp" +%s 2>/dev/null)"; then
  now_epoch="$(date -u +%s)"
  dump_age_hours="$(((now_epoch - dump_epoch) / 3600))"
else
  dump_age_hours="unknown"
fi
log "restoring $key (dump age: ${dump_age_hours} h)"

dump_counts="$(rclone_run cat "r2:$bucket/$key.counts" 2>"$rclone_err")" || die "the dump has no counts manifest ($key.counts): was it made by backup-dump.sh?"
[[ -n "$dump_counts" ]] || die "the counts manifest is empty."

# --- the target must be empty -------------------------------------------------------------------
log "checking that the temporary cluster is empty"
mongosh_script >"$scratch/empty.out" 2>"$check_err" <<'JS'
disableTelemetry();
const conn = connect(process.env.DRILL_URI);
const names = conn.adminCommand({ listDatabases: 1, nameOnly: true }).databases
  .map((d) => d.name)
  .filter((n) => !['admin', 'local', 'config'].includes(n));
let collections = 0;
for (const name of names) collections += conn.getSiblingDB(name).getCollectionNames().length;
print(collections === 0 ? 'EMPTY' : 'NOT_EMPTY');
JS
grep -qx EMPTY "$scratch/empty.out" || die "REFUSED: the temporary cluster already holds collections. Use a new, empty cluster."

# --- restore ------------------------------------------------------------------------------------
log "restoring (a free cluster throttles writes, so this can take a while)"
restore_started=$SECONDS
restore_began=1
# The temporary cluster's URI becomes a YAML config inside the container's memory-backed /tmp (the
# archive is on stdin, so the config cannot be). --stopOnError: the first error ends the restore.
rclone_run cat "r2:$bucket/$key" 2>"$rclone_err" |
  DRILL_URI="$drill_uri" docker run --rm -i --user 65534:65534 --read-only --cap-drop ALL \
    --security-opt no-new-privileges --memory 1g --pids-limit 256 \
    --tmpfs /tmp:rw,noexec,nosuid,size=1m,mode=1777 -e DRILL_URI \
    --entrypoint sh "$MONGO_TOOLS_IMAGE" -c \
    'umask 077; printf "uri: \"%s\"\n" "$DRILL_URI" >/tmp/restore.yml; exec mongorestore --config=/tmp/restore.yml --gzip --archive --stopOnError' \
    2>"$restore_err"
restore_seconds=$((SECONDS - restore_started))

# --- checks: counts and metadata only -----------------------------------------------------------
log "checking"
check_status=0
mongosh_script 2>"$check_err" <<'JS' || check_status=$?
disableTelemetry();
const conn = connect(process.env.DRILL_URI);
const dumped = {};
for (const line of (process.env.DUMP_COUNTS || '').split('\n')) {
  const [ns, count] = line.split('\t');
  if (ns) dumped[ns] = Number(count);
}
const skip = ['admin', 'local', 'config'];
const dbNames = conn.adminCommand({ listDatabases: 1, nameOnly: true }).databases
  .map((d) => d.name)
  .filter((n) => !skip.includes(n));
let failures = 0;
const restored = {};

print('== Collections: restored | in the dump ==');
for (const dbName of dbNames) {
  const database = conn.getSiblingDB(dbName);
  const names = database.getCollectionInfos({ type: 'collection' }).map((c) => c.name)
    .filter((n) => !n.startsWith('system.')).sort();
  for (const name of names) {
    const ns = `${dbName}.${name}`;
    const collection = database.getCollection(name);
    const count = collection.countDocuments({});
    restored[ns] = count;
    const expected = dumped[ns];
    // A TTL index (sessions, login attempts, account tokens) deletes documents on the restored
    // cluster too, between the dump and this check: fewer is expected there, more never is.
    const expires = collection.getIndexes().some((index) => index.expireAfterSeconds !== undefined);
    let verdict = 'DIFFERENT';
    if (expected === undefined) verdict = 'NOT IN DUMP';
    else if (expected === count) verdict = 'OK';
    else if (expires && count < expected) verdict = 'OK (TTL: expired since the dump)';
    if (!verdict.startsWith('OK')) failures += 1;
    print(`${ns}\t${count} | ${expected === undefined ? '-' : expected}\t${verdict}`);
  }
}
for (const ns of Object.keys(dumped)) {
  if (!(ns in restored)) {
    failures += 1;
    print(`${ns}\t- | ${dumped[ns]}\tMISSING AFTER RESTORE`);
  }
}

print('');
print('== Latest jobexecutions (job, status, finished at) ==');
let jobRows = 0;
for (const dbName of dbNames) {
  const rows = conn.getSiblingDB(dbName).getCollection('jobexecutions')
    .find({}, { _id: 0, jobName: 1, status: 1, finishedAt: 1 }).sort({ finishedAt: -1 }).limit(10).toArray();
  for (const row of rows) {
    jobRows += 1;
    const finished = row.finishedAt instanceof Date ? row.finishedAt.toISOString() : String(row.finishedAt);
    print(`${finished}\t${row.jobName}\t${row.status ?? 'SUCCESS (no status: written before #36)'}`);
  }
}
if (jobRows === 0) {
  failures += 1;
  print('no jobexecutions rows');
}

print('');
print('== migrations (id, applied at) ==');
let migrationRows = 0;
for (const dbName of dbNames) {
  const rows = conn.getSiblingDB(dbName).getCollection('migrations')
    .find({}, { _id: 1, appliedAt: 1 }).sort({ _id: 1 }).toArray();
  for (const row of rows) {
    migrationRows += 1;
    const applied = row.appliedAt instanceof Date ? row.appliedAt.toISOString() : String(row.appliedAt);
    print(`${row._id}\t${applied}`);
  }
}
if (migrationRows === 0) {
  failures += 1;
  print('no migrations rows');
}

print('');
print(failures === 0 ? 'RESULT: PASS' : `RESULT: FAIL (${failures} problem(s))`);
if (failures !== 0) quit(1);
JS
[[ "$check_status" -eq 0 ]] || die "the checks failed: see above. Record the failure and keep the drill's temporary cluster until it is understood."

completed=1
printf '\nRestore time: %s s. Total time: %s s. Dump age: %s h.\n' "$restore_seconds" "$((SECONDS - started))" "$dump_age_hours"
printf 'Next: record the result in #114 (no data), then delete the temporary cluster, its user and its access list entry.\n'
