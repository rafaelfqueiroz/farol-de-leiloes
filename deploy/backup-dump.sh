#!/usr/bin/env bash
# Dumps the production database to the private R2 backup bucket (BL-001, #114; ADR-002 Backups;
# docs/runbooks/backup-and-restore.md). Run ON THE VPS, as `deploy`, so MONGODB_URI never leaves
# the server: it is read from /srv/farol/env/backend.env and handed to `mongodump` on stdin, never
# on a command line, in a file or in the output (SC-16).
#
#   scp deploy/backup-dump.sh admin@<vps-hostname>:/tmp/farol-backup-dump.sh
#   ssh -t admin@<vps-hostname> sudo -u deploy -H bash /tmp/farol-backup-dump.sh
#
# The dump is streamed: `mongodump --gzip --archive` in a pinned `mongo` tools container, piped to
# `rclone rcat` in a pinned rclone container, into the bucket. No dump file is ever written to the
# server's disk (SC-15). The object is uploaded as `<key>.partial` and renamed only when the whole
# pipeline succeeded, so a dump that broke halfway never looks like a good one; a failure deletes
# the partial. Next to the archive it stores `<key>.counts`: collection names and document counts
# (metadata only), which restore-check.sh compares the restored copy with.
#
# Configuration, all from the environment (the two key values are asked for, hidden, when unset
# and a terminal is attached; nothing is stored on the server):
#   R2_BACKUP_BUCKET             the private backup bucket
#   R2_BACKUP_ACCOUNT_ID         the Cloudflare account id (builds the S3 endpoint), or
#   R2_BACKUP_ENDPOINT           the full https endpoint (EU-jurisdiction buckets differ)
#   R2_BACKUP_ACCESS_KEY_ID      } an R2 API token with "Object Read & Write", applied to the
#   R2_BACKUP_SECRET_ACCESS_KEY  } backup bucket only
#   DUMP_LABEL                   optional, `[a-z0-9-]`, appended to the object name (e.g. pre-0012)
#   DUMP_DB                      only when MONGODB_URI names no database
#   BACKEND_ENV_FILE             default /srv/farol/env/backend.env
#   MONGO_TOOLS_IMAGE, RCLONE_IMAGE   pinned by digest; bumping them is a reviewed change
#   DRY_RUN=1                    checks everything and prints the plan; runs no container
#
# Output: the object key, sizes and counts. Never a value of the environment file, a URI, a key or
# a document. Fails closed: any error leaves no good-looking object and exits non-zero.
set -euo pipefail
umask 077

# Tracing would print the URI and the keys (SC-16).
case "$-" in *x*) echo "Refusing to run with xtrace on: it would print secrets." >&2; exit 1 ;; esac

readonly BACKEND_ENV_FILE="${BACKEND_ENV_FILE:-/srv/farol/env/backend.env}"
readonly MONGO_TOOLS_IMAGE="${MONGO_TOOLS_IMAGE:-mongo:8.0.38@sha256:9441accde1ef1963cd2c03f8b375d0e68fd0eec1ee087fb5735a4a688023e4f4}"
readonly RCLONE_IMAGE="${RCLONE_IMAGE:-rclone/rclone:1.69.3@sha256:1f497a86a6466395e62a5886613a14b7b18809543566ef9fa35fa1371a7ecc0f}"
readonly KEY_PREFIX="mongodb"
readonly MIN_ARCHIVE_BYTES=256

die() { printf 'backup-dump: %s\n' "$*" >&2; exit 1; }
log() { printf 'backup-dump: %s\n' "$*" >&2; }

# --- configuration ------------------------------------------------------------------------------
bucket="${R2_BACKUP_BUCKET:-}"
[[ "$bucket" =~ ^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$ ]] || die "set R2_BACKUP_BUCKET to the backup bucket's name (3-63 characters: a-z, 0-9, -)."

endpoint="${R2_BACKUP_ENDPOINT:-}"
if [[ -z "$endpoint" ]]; then
  [[ "${R2_BACKUP_ACCOUNT_ID:-}" =~ ^[0-9a-f]{32}$ ]] || die "set R2_BACKUP_ACCOUNT_ID (32 hex characters) or R2_BACKUP_ENDPOINT."
  endpoint="https://${R2_BACKUP_ACCOUNT_ID}.r2.cloudflarestorage.com"
fi
endpoint_pattern='^https://[a-z0-9]{32}(\.(eu|fedramp))?\.r2\.cloudflarestorage\.com$'
[[ "$endpoint" =~ $endpoint_pattern ]] || die "the R2 endpoint must be https://<account id>.r2.cloudflarestorage.com (with .eu or .fedramp for those jurisdictions): the key pair is sent there."

label="${DUMP_LABEL:-}"
[[ -z "$label" || "$label" =~ ^[a-z0-9][a-z0-9-]{0,39}$ ]] || die "DUMP_LABEL may only hold a-z, 0-9 and - (40 characters at most)."

# Reads the last NAME=value line of an env file written by deploy/render-env.sh (single-quoted
# values, ADR-004) or by hand (bare values). Prints the value; the caller keeps it in a variable.
env_file_value() {
  local file="$1" name="$2" line
  line="$(grep -E "^${name}=" -- "$file" | tail -n 1)" || return 1
  line="${line#*=}"
  if [[ "$line" == \'*\' && ${#line} -ge 2 ]]; then
    line="${line:1:${#line}-2}"
  fi
  printf '%s' "$line"
}

[[ -r "$BACKEND_ENV_FILE" ]] || die "cannot read $BACKEND_ENV_FILE: run as the deploy user, on the server."
mongodb_uri="$(env_file_value "$BACKEND_ENV_FILE" MONGODB_URI)" || die "MONGODB_URI is not in $BACKEND_ENV_FILE."
uri_pattern='^mongodb(\+srv)?://[^[:space:]"'"'"'\]+$'
[[ "$mongodb_uri" =~ $uri_pattern ]] || die "MONGODB_URI in $BACKEND_ENV_FILE is not a plain mongodb:// or mongodb+srv:// URI (value not shown)."

# The database the URI names (after the host list, before the query). Without one, DUMP_DB is needed.
uri_rest="${mongodb_uri#*://}"
uri_rest="${uri_rest%%\?*}"
uri_rest="${uri_rest##*@}"
uri_db=""
if [[ "$uri_rest" == */* ]]; then
  uri_db="${uri_rest#*/}"
fi
db_args=()
if [[ -z "$uri_db" ]]; then
  [[ "${DUMP_DB:-}" =~ ^[A-Za-z0-9_-]{1,64}$ ]] || die "MONGODB_URI names no database: set DUMP_DB to the application's database name."
  db_args=(--db "$DUMP_DB")
fi

timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
object="farol-prod-${timestamp}${label:+-$label}.archive"
final_key="$KEY_PREFIX/$object"
partial_key="$final_key.partial"
counts_key="$final_key.counts"

if [[ "${DRY_RUN:-}" == 1 ]]; then
  log "dry run: nothing is dumped or uploaded."
  log "would dump the database named by MONGODB_URI in $BACKEND_ENV_FILE (value not shown)"
  log "  with $MONGO_TOOLS_IMAGE"
  log "  to bucket '$bucket' at $endpoint, key $final_key (via $partial_key and $counts_key), with $RCLONE_IMAGE"
  exit 0
fi

command -v docker >/dev/null || die "docker is not installed or not on PATH."

# The R2 key pair: from the environment, or asked for hidden. Never echoed, never stored.
ask_secret() {
  local name="$1" prompt="$2" value="${!1:-}"
  if [[ -z "$value" ]]; then
    [[ -t 0 && -r /dev/tty ]] || die "set $name, or run with a terminal so it can be asked for."
    read -r -s -p "$prompt: " value </dev/tty
    printf '\n' >&2
  fi
  [[ -n "$value" && "$value" =~ ^[A-Za-z0-9/+=_.-]+$ ]] || die "$name is empty or holds unexpected characters."
  printf -v "$name" '%s' "$value"
}
ask_secret R2_BACKUP_ACCESS_KEY_ID "R2 access key id (backup bucket only)"
ask_secret R2_BACKUP_SECRET_ACCESS_KEY "R2 secret access key"
# Pulled first, so that the pull's progress is not mixed into the tools' diagnostics and a registry
# problem fails before anything is dumped. The images are pinned by digest.
docker pull --quiet "$MONGO_TOOLS_IMAGE" >/dev/null || die "could not pull $MONGO_TOOLS_IMAGE."
docker pull --quiet "$RCLONE_IMAGE" >/dev/null || die "could not pull $RCLONE_IMAGE."

# --- scratch space for the tools' diagnostics (never the dump itself) ---------------------------
scratch="$(mktemp -d)"
chmod 700 "$scratch"
dump_err="$scratch/mongodump.err"
upload_err="$scratch/upload.err"
completed=0
partial_may_exist=0
counts_may_exist=0

# Everything the tools print on failure passes through here: the URI, the password in it and the R2
# keys are replaced before a line is shown (the tools already mask credentials; this is a second net).
redact() {
  local text secret password
  text="$(tail -n 15 -- "$1" 2>/dev/null || true)"
  # A tool's error can carry a document's values (a duplicate key's `dup key: { email: ... }`, a
  # validation error's details): every line is cut before the first value, and kept short (SC-15).
  text="$(printf '%s\n' "$text" | sed -E 's/dup key.*$/dup key: (value hidden)/; s/[{].*$/{ (hidden)/' | cut -c 1-300)"
  password="${mongodb_uri#*://}"
  password="${password%%@*}"
  password="${password#*:}"
  for secret in "$mongodb_uri" "$password" "$R2_BACKUP_ACCESS_KEY_ID" "$R2_BACKUP_SECRET_ACCESS_KEY"; do
    if [[ -n "$secret" && ${#secret} -ge 4 ]]; then
      text="${text//"$secret"/<redacted>}"
    fi
  done
  printf '%s\n' "$text" >&2
}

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

# Deletes an object this run may have created. Nothing is said when it is not there; when the
# bucket cannot even be asked, deletion is attempted anyway. stdin is closed so the container
# never reads the terminal.
delete_if_present() {
  local key="$1" listing rc
  # rclone lsf exits 3 for an object that is not there.
  listing="$(rclone_run lsf "r2:$bucket/$key" 2>/dev/null </dev/null)" && rc=0 || rc=$?
  if [[ "$rc" -eq 3 || ( "$rc" -eq 0 && -z "$listing" ) ]]; then
    return 0
  fi
  rclone_run deletefile "r2:$bucket/$key" >/dev/null 2>&1 </dev/null || log "could not delete $key: delete it in the bucket by hand."
}

cleanup() {
  local status=$?
  if [[ "$completed" -ne 1 ]]; then
    log "FAILED (exit $status): no backup was made."
    if [[ -s "$dump_err" ]]; then log "mongodump said (credentials masked):"; redact "$dump_err"; fi
    if [[ -s "$upload_err" ]]; then log "rclone said (credentials masked):"; redact "$upload_err"; fi
    if [[ "$partial_may_exist" -eq 1 ]]; then delete_if_present "$partial_key"; fi
    if [[ "$counts_may_exist" -eq 1 ]]; then delete_if_present "$counts_key"; fi
  fi
  rm -rf -- "$scratch"
  # A failure inside this trap must not hide the original exit status.
  return 0
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' HUP TERM

# --- dump and stream ----------------------------------------------------------------------------
started=$SECONDS
log "dumping to bucket '$bucket', key $final_key (streamed, no local file)"
partial_may_exist=1
# The URI goes to mongodump as a YAML config on stdin (`printf` is a builtin: no process holds it
# in its arguments). mongodump's own stderr, which names collections and counts, is kept for the
# manifest and shown only on failure.
printf 'uri: "%s"\n' "$mongodb_uri" |
  docker run --rm -i --user 65534:65534 --read-only --cap-drop ALL --security-opt no-new-privileges \
    --memory 1g --pids-limit 256 --entrypoint mongodump "$MONGO_TOOLS_IMAGE" \
    --config=/dev/stdin ${db_args[@]+"${db_args[@]}"} --gzip --archive 2>"$dump_err" |
  rclone_run rcat "r2:$bucket/$partial_key" 2>"$upload_err"

# The manifest: `<database>.<collection>\t<documents>` from mongodump's "done dumping `db.coll` (N
# documents)" lines (the name is in backticks in mongodump 100.x; the pattern accepts both).
# shellcheck disable=SC2016 # the backticks are part of the pattern, not a command substitution
manifest="$(sed -nE 's/.*done dumping `?([^ `]+)`? \(([0-9]+) documents?\).*/\1\t\2/p' "$dump_err")"
[[ -n "$manifest" ]] || die "mongodump reported no collection: refusing to keep an empty dump."
collections="$(printf '%s\n' "$manifest" | wc -l | tr -d ' ')"
documents="$(printf '%s\n' "$manifest" | awk -F '\t' '{ n += $2 } END { print n + 0 }')"

size_json="$(rclone_run size --json "r2:$bucket/$partial_key" 2>"$upload_err")"
bytes="$(printf '%s' "$size_json" | sed -nE 's/.*"bytes": ?([0-9]+).*/\1/p')"
[[ "$bytes" =~ ^[0-9]+$ && "$bytes" -ge "$MIN_ARCHIVE_BYTES" ]] || die "the uploaded archive is missing or too small (${bytes:-unknown} bytes)."

counts_may_exist=1
printf '%s\n' "$manifest" | rclone_run rcat "r2:$bucket/$counts_key" 2>"$upload_err"
# S3 has no rename: the move is a copy, then a delete. When the delete half fails the archive is
# already complete under its final name, so it is kept with its counts and only the partial goes.
if ! rclone_run moveto "r2:$bucket/$partial_key" "r2:$bucket/$final_key" 2>"$upload_err" </dev/null; then
  present="$(rclone_run lsf "r2:$bucket/$final_key" 2>/dev/null </dev/null)" || present=""
  [[ -n "$present" ]] || die "could not move the upload to its final key."
  log "the archive is in place, but the partial copy could not be removed in the same step."
  delete_if_present "$partial_key"
fi
partial_may_exist=0
counts_may_exist=0
completed=1

log "done in $((SECONDS - started)) s."
printf 'key=%s bytes=%s collections=%s documents=%s\n' "$final_key" "$bytes" "$collections" "$documents"
printf 'Next: delete this key when the migration it protects is proven, or by the 30-day lifecycle rule (SC-15, SPEC-010 BR-010-15).\n'
