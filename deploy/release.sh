#!/usr/bin/env bash
# Server side of the deploy job in .github/workflows/deploy.yml (ADR-002, DEVELOPMENT §12). It
# automates the runbook's "Deploy a release" and "Roll back" (docs/runbooks/deploy-and-rollback.md)
# and runs as `deploy` in /srv/farol. The workflow sends this file over SSH on every run, so the
# server never runs a stale copy:
#
#   ssh <server> bash -s -- prepare        < deploy/release.sh   # prints the SHA to roll back to
#   ssh <server> bash -s -- deploy <sha>   < deploy/release.sh
#   ssh <server> bash -s -- rollback <previous> <failed> < deploy/release.sh
#   ssh <server> bash -s -- prune <sha> <previous> < deploy/release.sh
#
# prepare   Empties /srv/farol/.incoming, where the workflow then copies this commit's
#           compose.production.yml and Caddyfile, and into .incoming/env the env files it rendered
#           from the deploy-production environment (deploy/render-env.sh, ADR-004). Prints the
#           running release's SHA (empty on the first deploy): the backend container's image tag
#           while it is healthy, else the last successful release in /srv/farol/.release.
# deploy    Backs up the running release's files to /srv/farol/.previous (from
#           /srv/farol/.released, the files of the last successful release, when that is what
#           runs) and installs the incoming ones, the env files in /srv/farol/env, before anything
#           else, because the migration reads them too. Then pulls, runs the gated migration
#           (DV-34), replaces the single backend, starts frontend and Caddy, reloads Caddy and
#           waits for the backend's Docker health check (AR-48). Writes the SHA to
#           /srv/farol/.release, and the files to /srv/farol/.released, only on success. It does not
#           remove old images: that is `prune`, a separate workflow step, so a slow or dropped
#           cleanup can never be taken for a failed deploy and roll back a healthy release.
# rollback  <previous> is the SHA to redeploy, <failed> the release that failed (named in the
#           refusal). Restores the files, env files included, from /srv/farol/.previous and
#           redeploys <previous> without migrations: they are forward-only and expand/contract
#           (AR-28, DV-33). Unless a contract release is pending (see below): then it touches
#           nothing and exits 3.
# prune     Removes the app's older images (best effort, see prune_old_images): only <sha>, the
#           release that runs, and <previous> (optional: the SHA the job recorded as running before
#           the deploy, the rollback target; empty on the first deploy) stay on the disk. The
#           workflow runs it after the external health check passed, never after a failure or a
#           rollback. A rollback always runs `dc pull` from GHCR, so keeping <previous> only makes
#           that pull fast; it is not what makes a rollback possible.
#
# Contract releases (AR-28, DV-33, #280). A migration flagged `contract: true` leaves data the
# previous release cannot run on. `npm run migrate` prints `FAROL_CONTRACT_APPLIED <id>` on a line
# of its own, right after recording such a migration (backend/src/migrations/contract-marker.ts).
# `deploy` and `rollback` share an exclusive lock on /srv/farol/.lock (flock, released when the last
# process holding it dies): a timeout or a dropped SSH session does not stop a running deploy, so
# `deploy` refuses to start when it is held (exit 1) and `rollback` waits for it up to 10 minutes
# (RELEASE_LOCK_WAIT_SECONDS), then reads the record; if the lock is still held, it refuses (exit 3).
# The lock covers the script and its `docker compose run` client, not the migrate container, which
# can outlive a dead client: `deploy` refuses to start (1) and `rollback` refuses (3) while a
# container of the project's `migrate` service exists or docker cannot say. A durable
# /srv/farol/.migrating (holding the SHA) is made, umask 077, before the migrate run (if it cannot
# be, `deploy` exits 1 before any data change) and removed only when the run's output ended with its
# report kept; `rollback` refuses (3) while it exists, and a later deploy whose own run ends
# cleanly removes a leftover one. There is no time limit on the migrate run.
# `deploy` appends each one, as it streams by, as a line `<sha> <id>` to
# /srv/farol/.contract-release, so a deploy killed mid-migration has left its record. The file is
# dropped when a deploy starts and the last successful release (.release) has a line in it,
# otherwise kept. A deploy whose backend container became healthy while the file exists appends
# `<sha> known` (before the workflow's external health check): it ran on contracted data, so it
# is a valid rollback base. `rollback <previous> <failed>` refuses, exit 3, when the file has lines
# and none is for <previous> (a target older than the contract). The response is to fix forward or
# restore the dump (docs/runbooks/deploy-and-rollback.md, "Contract releases"). Ids only, no data
# (SC-15).
#
# The files form two sets, each backed up and restored whole: the compose file and Caddyfile, and
# the three env files. A server whose last release predates ADR-004 has no env set yet: its first
# deploy then backs up the compose set alone, and a rollback puts back a compose file that still
# reads /etc/farol, which therefore stays in place until that deploy has succeeded.
#
# A container is recreated when its env file changes. Compose would do it anyway (its
# configuration hash covers the environment it reads from env_file), but the deploy asks for it
# explicitly with --force-recreate, so it does not depend on that. Caddy needs a recreate: a
# reload re-reads the Caddyfile, not the container's environment.
#
# Exit codes: 0 done; 1 failed before the backend was touched, so the running version is
# untouched and there is nothing to roll back (also a usage error); 2 failed after the backend was
# replaced, or after a contract migration ran (the data no longer suits the running version); 3
# (`rollback` only) refused because a contract release is pending or a deploy is still running; 4
# (`deploy` only) the record of the contract migrations could not be written, so the job must not
# roll back. `prune` exits 0 whatever the
# cleanup does (a usage error aside, which is 1).
#
# Secrets reach the server only as the env files the workflow copies over SSH, never on a command
# line. They are kept in directories of mode 700, in files of mode 600 owned by `deploy`, and
# nothing below prints them (SC-16, DV-35). One backend instance only, never scaled (ADR-002).
set -euo pipefail

# RELEASE_APP_DIR is for the tests (backend/test/structural/release-contract.spec.ts) only.
readonly APP_DIR="${RELEASE_APP_DIR:-/srv/farol}"
readonly RELEASE_FILE="$APP_DIR/.release"
readonly INCOMING_DIR="$APP_DIR/.incoming"
readonly BACKUP_DIR="$APP_DIR/.previous"
readonly RELEASED_DIR="$APP_DIR/.released"
readonly CONTRACT_FILE="$APP_DIR/.contract-release"
readonly LOCK_FILE="$APP_DIR/.lock"
# util-linux flock; only the tests name another command (to play it missing).
readonly FLOCK="${RELEASE_FLOCK:-flock}"
# Holds the SHA while its migrate run may still change data: made before the run, removed only when
# the run's output stream ended with its contract report kept. `rollback` refuses while it exists.
readonly MIGRATING_FILE="$APP_DIR/.migrating"
# How long `rollback` waits for a running deploy (seconds). The workflow's rollback step timeout
# must stay above it. Only the tests set RELEASE_LOCK_WAIT_SECONDS: ssh passes no environment.
readonly LOCK_WAIT_SECONDS="${RELEASE_LOCK_WAIT_SECONDS:-600}"
# What `npm run migrate` prints per contract migration it applied
# (backend/src/migrations/contract-marker.ts).
readonly CONTRACT_MARKER=FAROL_CONTRACT_APPLIED
readonly CONFIG_FILES=(compose.production.yml Caddyfile)
readonly ENV_FILES=(env/caddy.env env/frontend.env env/backend.env)
# The services whose env file the files being installed change (set by note_env_changes).
RECREATE=()
# The image's HEALTHCHECK has a 60 s start period, then 3 failures 30 s apart before `unhealthy`.
readonly HEALTH_WAIT_SECONDS=300

log() { printf '==> %s\n' "$*" >&2; }
error() { printf '::error::%s\n' "$*" >&2; }
warn() { printf '::warning::%s\n' "$*" >&2; }

is_sha() { [[ "$1" =~ ^[0-9a-f]{40}$ ]]; }

dc() { docker compose -f "$APP_DIR/compose.production.yml" "$@"; }

# copy_files <from> <to> <file>... The compose file and Caddyfile are copied in place (cp keeps
# the inode), because compose bind-mounts the Caddyfile as a single file and a replaced inode would
# stay invisible to the running Caddy. Env files are read by compose only; they get mode 600 in a
# directory of mode 700.
copy_files() {
  local from="$1" to="$2" file
  shift 2
  for file in "$@"; do
    case "$file" in
      env/*)
        install -d -m 700 "$to/env"
        chmod 700 "$to/env"
        install -m 600 -- "$from/$file" "$to/$file"
        ;;
      *)
        cp -- "$from/$file" "$to/$file"
        ;;
    esac
  done
}

# has_files <dir> <file>...
has_files() {
  local dir="$1" file
  shift
  for file in "$@"; do
    [[ -s "$dir/$file" ]] || return 1
  done
}

# copy_sets <from> <to>: copies each set whose files are all in <from>.
copy_sets() {
  local from="$1" to="$2"
  if has_files "$from" "${CONFIG_FILES[@]}"; then
    copy_files "$from" "$to" "${CONFIG_FILES[@]}"
  fi
  if has_files "$from" "${ENV_FILES[@]}"; then
    copy_files "$from" "$to" "${ENV_FILES[@]}"
  fi
}

# note_env_changes <dir>: the services whose env file in <dir> differs from the installed one.
note_env_changes() {
  local from="$1" service
  RECREATE=()
  has_files "$from" "${ENV_FILES[@]}" || return 0
  for service in caddy frontend backend; do
    if ! cmp -s -- "$from/env/$service.env" "$APP_DIR/env/$service.env"; then
      RECREATE+=("$service")
    fi
  done
  if ((${#RECREATE[@]})); then
    log "Env file changed for: ${RECREATE[*]}"
  fi
}

needs_recreate() { [[ " ${RECREATE[*]-} " == *" $1 "* ]]; }

backend_container() {
  # Compose needs RELEASE_SHA to read the file even for `ps`; any value will do here.
  RELEASE_SHA="${RELEASE_SHA:-unset}" dc ps -a -q backend 2>/dev/null | head -n 1
}

running_sha() {
  local id image tag health saved
  id="$(backend_container || true)"
  if [[ -n "$id" ]]; then
    health="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{end}}' "$id" 2>/dev/null || true)"
    image="$(docker inspect --format '{{.Config.Image}}' "$id" 2>/dev/null || true)"
    tag="${image##*:}"
    if [[ "$health" == "healthy" ]] && is_sha "$tag"; then
      printf '%s\n' "$tag"
      return
    fi
  fi
  if [[ -f "$RELEASE_FILE" ]]; then
    saved="$(head -n 1 "$RELEASE_FILE")"
    if is_sha "$saved"; then
      printf '%s\n' "$saved"
      return
    fi
  fi
  printf '\n'
}

wait_for_backend() {
  local deadline=$((SECONDS + HEALTH_WAIT_SECONDS)) id status
  id="$(backend_container)"
  if [[ -z "$id" ]]; then
    error "No backend container after starting it"
    return 1
  fi
  while true; do
    status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$id" 2>/dev/null || echo missing)"
    case "$status" in
      healthy)
        log "Backend container is healthy"
        return 0
        ;;
      unhealthy | missing | none)
        error "Backend container health is '$status'"
        return 1
        ;;
    esac
    if ((SECONDS >= deadline)); then
      error "Backend container still '$status' after ${HEALTH_WAIT_SECONDS}s"
      return 1
    fi
    sleep 5
  done
}

# A no-op when the Caddyfile did not change; fails on an invalid one. Retried because a Caddy
# container that `up` has just created needs a moment before its admin endpoint answers.
reload_caddy() {
  local attempt
  for attempt in 1 2 3 4 5 6; do
    if dc exec -T caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile; then
      return 0
    fi
    log "Caddy reload attempt $attempt failed, retrying"
    sleep 5
  done
  error "Caddy did not accept the Caddyfile"
  return 1
}

# Runbook steps 4 and 5: one backend instance only, stopped before its replacement starts. Each
# step returns explicitly: callers test this function, and `set -e` does not apply inside a test.
replace_and_wait() {
  local backend_flags=() recreate=() service
  if needs_recreate backend; then
    backend_flags=(--force-recreate)
  fi
  log "Replacing the backend (one instance)"
  dc stop backend || return 1
  dc up -d --no-deps "${backend_flags[@]+"${backend_flags[@]}"}" backend || return 1
  for service in frontend caddy; do
    if needs_recreate "$service"; then
      recreate+=("$service")
    fi
  done
  if ((${#recreate[@]})); then
    log "Recreating ${recreate[*]} for its new env file"
    dc up -d --no-deps --force-recreate "${recreate[@]}" || return 1
  fi
  log "Starting frontend and Caddy"
  dc up -d frontend caddy || return 1
  log "Reloading Caddy's configuration"
  reload_caddy || return 1
  log "Waiting for the backend's health check (up to ${HEALTH_WAIT_SECONDS}s)"
  wait_for_backend
}

# The SHA and the files of the last successful release, so a later deploy backs up these and not
# the files of a failed release that was never rolled back.
record_release() {
  install -d -m 700 "$RELEASED_DIR"
  chmod 700 "$RELEASED_DIR"
  copy_sets "$APP_DIR" "$RELEASED_DIR"
  printf '%s\n' "$1" >"$RELEASE_FILE.tmp"
  mv -f -- "$RELEASE_FILE.tmp" "$RELEASE_FILE"
}

# Keeps the files of the running release in $BACKUP_DIR, each set on its own: the snapshot of the
# last successful release when that is what runs, otherwise (a release deployed by hand) the files
# in place. A set with nothing to back up leaves none behind, so a rollback never restores a set
# older than the running one.
back_up_files() {
  local running saved="" snapshot=false
  running="$(running_sha)"
  [[ -f "$RELEASE_FILE" ]] && saved="$(head -n 1 "$RELEASE_FILE")"
  if [[ -n "$running" && "$running" == "$saved" ]]; then
    snapshot=true
  fi
  install -d -m 700 "$BACKUP_DIR"
  chmod 700 "$BACKUP_DIR"
  back_up_set "$snapshot" "${CONFIG_FILES[@]}"
  back_up_set "$snapshot" "${ENV_FILES[@]}"
}

# back_up_set <true to prefer the last release's snapshot> <file>...
back_up_set() {
  local snapshot="$1" file
  shift
  for file in "$@"; do
    rm -f -- "${BACKUP_DIR:?}/$file"
  done
  if [[ "$snapshot" == true ]] && has_files "$RELEASED_DIR" "$@"; then
    copy_files "$RELEASED_DIR" "$BACKUP_DIR" "$@"
  elif has_files "$APP_DIR" "$@"; then
    copy_files "$APP_DIR" "$BACKUP_DIR" "$@"
  fi
}

# prune_old_images <new sha> <previous sha or empty>: removes every local image of the app's
# frontend and backend repositories whose tag is neither of the two SHAs, so the disk does not fill
# with one pair of images per deploy. Run by `prune` only, after a successful deploy and its health
# check, never by prepare, deploy or rollback. Best effort: the release is already live and a
# cleanup problem must not turn it into a failed deploy, so every failure here is a warning.
#
# The repositories come from the compose file for the new SHA (the images that carry it), not from
# a constant, so a renamed image is followed. Images go one by one by exact repository:tag, never
# `docker image prune -a`, so Caddy and anything else on the host stay. An image a container still
# uses is refused by docker and left. A rollback always runs `dc pull` from GHCR, which holds every
# SHA, so the kept previous image only makes that pull fast; removing it does not block a rollback.
# The final prune takes dangling layers only (no tag at all).
prune_old_images() {
  local new="$1" previous="$2" image repo ref tag
  local images repos=() keep=("$new")
  if is_sha "$previous"; then
    keep+=("$previous")
  fi
  images="$(dc config --images)" || {
    warn "Image cleanup skipped: docker compose config failed"
    return 0
  }
  while IFS= read -r image; do
    if [[ "$image" == *":$new" ]]; then
      repos+=("${image%":$new"}")
    fi
  done <<<"$images"
  if ((${#repos[@]} == 0)); then
    warn "Image cleanup skipped: no image for $new in the compose file"
    return 0
  fi
  log "Removing the app's images other than ${keep[*]}"
  for repo in $(printf '%s\n' "${repos[@]}" | sort -u); do
    while IFS= read -r ref; do
      tag="${ref##*:}"
      if [[ -z "$tag" || "$tag" == "<none>" || " ${keep[*]} " == *" $tag "* ]]; then
        continue
      fi
      docker image rm "$ref" >/dev/null || warn "Could not remove image $ref"
    done < <(docker image ls "$repo" --format '{{.Repository}}:{{.Tag}}' || true)
  done
  docker image prune -f >/dev/null || warn "Could not prune dangling image layers"
}

# forget_contract_record_if_released: the record belongs to the database, not to one release. It is
# dropped only once the last successful release (.release) has a line in it (the contract release
# itself, or a `known` one): that release is the rollback base and already knows the contract, so
# every later rollback target will too. Until then it stays, through any number of failed
# fix-forward deploys, so none of them can be rolled back to a release older than the contract.
forget_contract_record_if_released() {
  local released
  [[ -f "$CONTRACT_FILE" && -f "$RELEASE_FILE" ]] || return 0
  released="$(head -n 1 "$RELEASE_FILE")"
  if is_sha "$released" && grep -q -- "^$released " "$CONTRACT_FILE"; then
    rm -f -- "$CONTRACT_FILE"
  fi
}

# stream_migrate_output <sha>: stdin to stdout, line by line, and each exact marker line (a log line
# that merely contains the marker does not count) with a well-formed id (AR-29) is appended to the
# record as `<sha> <id>` the moment it arrives, not when the migration ends: a deploy that dies
# mid-migration (dropped SSH, timeout, kill) has then already left its record, which is written
# before the line is echoed. Keeps reading and echoing after a failed append, so the migration is not
# cut off, and returns 4 at the end: the report may be lost, so the deploy must fail closed. Ids only
# (SC-15).
readonly CONTRACT_LINE="^$CONTRACT_MARKER ([0-9]{4}-[a-z0-9]+(-[a-z0-9]+)*)\$"
stream_migrate_output() {
  local sha="$1" line lost=0
  umask 077
  while IFS= read -r line || [[ -n "$line" ]]; do
    if [[ "$line" =~ $CONTRACT_LINE ]]; then
      (printf '%s %s\n' "$sha" "${BASH_REMATCH[1]}" >>"$CONTRACT_FILE") 2>/dev/null || lost=1
    fi
    # After the record: a lost echo must not lose it. In a subshell, so that a broken pipe kills
    # only the subshell (SIGPIPE) and not this loop, and so that bash's stdout buffer, which keeps
    # a line whose write failed and would flush it into the next redirected file (the record
    # included), dies with it.
    (printf '%s\n' "$line") 2>/dev/null || true
  done
  ((lost == 0)) || return 4
}

# refuse_contract_rollback <rollback target> <failed release>: exit status 3, with what to do, when
# a record exists and the target has no line in it: the target predates a contract migration and
# cannot run on the data, whichever release failed (the contract release or a fix-forward one). A
# line for the target (the contract release itself, or a `known` one: a release whose backend
# became healthy after the contract ran) does not refuse.
refuse_contract_rollback() {
  local target="$1" failed="$2" shas ids
  [[ -e "$CONTRACT_FILE" ]] || return 0 # -e: a record that exists but cannot be read still refuses
  ! grep -q -- "^$target " "$CONTRACT_FILE" || return 0
  ids="$(grep -v -- ' known$' "$CONTRACT_FILE" | cut -d' ' -f2 | sort -u | paste -sd' ' - || true)"
  shas="$(grep -v -- ' known$' "$CONTRACT_FILE" | cut -d' ' -f1 | sort -u | paste -sd' ' - || true)"
  error "Release $failed failed while a contract release is pending (contract release $shas, migrations $ids); automatic rollback refused, $target cannot run on this data: fix forward or restore the dump, see docs/runbooks/deploy-and-rollback.md (AR-28, DV-33)"
  return 3
}

# note_known_release <sha>: called once the release's backend container is healthy (before the
# workflow's external health check) while a record exists: it ran on contracted data, so it is a
# valid rollback base from now on.
note_known_release() {
  [[ -e "$CONTRACT_FILE" ]] || return 0
  (umask 077 && printf '%s known\n' "$1" >>"$CONTRACT_FILE") || warn "Could not note $1 as a known release"
}

# acquire_release_lock <wait seconds>: an exclusive lock, shared by `deploy` and `rollback`, on
# file descriptor 9 of $LOCK_FILE (mode 600). flock(1) ties it to the open file, so it goes when
# the last process holding it dies, whatever killed them, and a child (docker) that outlives its
# parent keeps it. 0 means do not wait. Needs util-linux flock (the server's Ubuntu has it).
acquire_release_lock() {
  local wait="$1" old_umask
  if ! command -v "$FLOCK" >/dev/null; then
    error "flock (util-linux) is required"
    return 6
  fi
  old_umask="$(umask)"
  umask 077
  if ! { exec 9>>"$LOCK_FILE"; } 2>/dev/null; then
    umask "$old_umask"
    error "Cannot open $LOCK_FILE"
    return 5
  fi
  umask "$old_umask"
  if ((wait == 0)); then
    "$FLOCK" -n 9
  else
    "$FLOCK" -w "$wait" 9
  fi
}

# migrate_container_exists: 0 when a container of this compose project's `migrate` service exists
# (`ps -a`: also an exited one-off that a killed `compose run --rm` client never removed), 1 when none, 2 when docker cannot say. The
# lock is held by the script and its `docker compose run` client; that client can die (SSH gone, OOM,
# kill) while the container goes on and may still apply a contract migration, so the container is
# checked on its own. The compose project is the directory name (no `name:` in the compose file).
migrate_container_exists() {
  local ids project
  project="$(basename "$APP_DIR")"
  ids="$(docker ps -aq --filter "label=com.docker.compose.project=$project" \
    --filter "label=com.docker.compose.service=migrate")" || return 2
  [[ -n "$ids" ]]
}

prepare() {
  # An orphaned deploy or rollback may still be running (its SSH session or step is gone but the
  # script is not): emptying .incoming under it would pull its files away. Do not wait.
  local lock_status=0
  acquire_release_lock 0 || lock_status=$?
  if ((lock_status == 1)); then
    error "Another release operation is running (deploy or rollback holds $LOCK_FILE); nothing was prepared"
    return 1
  elif ((lock_status != 0)); then
    return 1
  fi
  install -d -m 700 "$INCOMING_DIR"
  chmod 700 "$INCOMING_DIR"
  rm -rf -- "${INCOMING_DIR:?}"/*
  install -d -m 700 "$INCOMING_DIR/env"
  running_sha
}

deploy() {
  local sha="$1" migrate_status migrate_statuses
  local lock_status=0
  acquire_release_lock 0 || lock_status=$?
  if ((lock_status == 1)); then
    error "Another release operation is running (deploy or rollback holds $LOCK_FILE); this deploy did not start"
    return 1
  elif ((lock_status != 0)); then
    return 1 # the reason was printed (cannot open the lock file, flock missing)
  fi
  local migrate_found=0
  migrate_container_exists || migrate_found=$?
  if ((migrate_found != 1)); then
    error "A migrate container exists (or docker cannot say); this deploy did not start. Check docker ps, the migrations collection and docs/runbooks/deploy-and-rollback.md"
    return 1
  fi
  if ! has_files "$INCOMING_DIR" "${CONFIG_FILES[@]}" "${ENV_FILES[@]}"; then
    error "Missing ${CONFIG_FILES[*]} ${ENV_FILES[*]} in $INCOMING_DIR"
    return 1
  fi
  export RELEASE_SHA="$sha"

  # Before the migration, which reads the new env files too.
  log "Installing this release's compose file, Caddyfile and env files (previous ones kept in $BACKUP_DIR)"
  back_up_files
  note_env_changes "$INCOMING_DIR"
  copy_files "$INCOMING_DIR" "$APP_DIR" "${CONFIG_FILES[@]}" "${ENV_FILES[@]}"
  rm -f -- "$INCOMING_DIR"/env/*.env

  log "Pulling frontend and backend $sha"
  if ! dc pull frontend backend; then
    restore_files
    error "Pull failed; the running version is untouched"
    return 1
  fi

  log "Running the migrations (DV-34)"
  forget_contract_record_if_released
  # Fail closed (AR-28): a durable note that a migrate run may be changing data, made before it.
  if ! (umask 077 && printf '%s\n' "$sha" >"$MIGRATING_FILE") 2>/dev/null; then
    restore_files
    error "Cannot create $MIGRATING_FILE; the migration did not run and the running version is untouched"
    return 1
  fi
  # The record is written while the output streams (see stream_migrate_output), so no capture file.
  set +e
  dc --profile migrate run --rm -T migrate | stream_migrate_output "$sha"
  migrate_statuses=("${PIPESTATUS[@]}")
  set -e
  migrate_status="${migrate_statuses[0]}"
  # The run ended and its report was kept: remove the note, unless the migrate client died (a
  # status of 128 or more: its container may still be running or may have been cut off) or a
  # migrate container is still there. A leftover note is cleared by hand (runbook).
  if ((migrate_statuses[1] == 0 && migrate_status < 128)); then
    local container_found=0
    migrate_container_exists || container_found=$?
    if ((container_found == 1)); then
      rm -f -- "$MIGRATING_FILE"
    fi
  fi
  if ((migrate_statuses[1] != 0)); then
    # A contract report may have been lost: assume the worst, and make sure nothing rolls back.
    (umask 077 && printf '%s %s\n' "$sha" "capture-failed" >>"$CONTRACT_FILE") 2>/dev/null || true
    error "Could not record the migration output of $sha; treating it as a contract release (AR-28). The job must not roll back: check the migrations, then fix forward or restore the dump"
    return 4
  fi
  if [[ -f "$CONTRACT_FILE" ]] && grep -q -- "^$sha " "$CONTRACT_FILE"; then
    warn "Release $sha applied a contract migration: it can no longer be rolled back automatically (AR-28)"
  fi
  if ((migrate_status != 0)); then
    if [[ -f "$CONTRACT_FILE" ]] && grep -q -- "^$sha " "$CONTRACT_FILE"; then
      # A contract migration ran before the failure: the running version no longer fits the data.
      error "Migration failed after a contract migration of $sha ran; the job must not roll back (AR-28). Fix forward or restore the dump"
      return 2
    fi
    restore_files
    error "Migration failed; the running version is untouched (DV-34). Fix forward or abandon the release"
    return 1
  fi

  if ! replace_and_wait; then
    error "Release $sha failed after the backend was replaced"
    return 2
  fi
  record_release "$sha"
  note_known_release "$sha"
  log "Released $sha"
}

# prune <new sha> [<previous sha>]: always returns 0 (a cleanup is never a failure). `dc config`
# needs RELEASE_SHA to interpolate the compose file.
prune() {
  export RELEASE_SHA="$1"
  prune_old_images "$1" "${2:-}" || warn "Image cleanup failed; the release is live"
  return 0
}

# Puts back the files of the running version, env files included, after a failure before the
# backend was touched. Its containers never read the new ones, so none needs recreating.
restore_files() {
  copy_sets "$BACKUP_DIR" "$APP_DIR"
}

rollback() {
  local sha="$1" failed="$2"
  # A deploy may still be running (a timeout or a dropped SSH session does not stop it): wait for
  # it, then read the record it left.
  local lock_status=0
  acquire_release_lock "$LOCK_WAIT_SECONDS" || lock_status=$?
  if ((lock_status == 1)); then
    error "A deploy is still running after ${LOCK_WAIT_SECONDS}s; automatic rollback refused: check the server, then fix forward or restore the dump, see docs/runbooks/deploy-and-rollback.md (AR-28, DV-33)"
    return 3
  elif ((lock_status != 0)); then
    error "Automatic rollback refused: the release lock could not be taken (see above); fix forward or restore the dump, see docs/runbooks/deploy-and-rollback.md (AR-28, DV-33)"
    return 3
  fi
  local migrate_found=0
  migrate_container_exists || migrate_found=$?
  if ((migrate_found != 1)); then
    error "A migrate container exists (or docker cannot say) and may still apply a contract migration; automatic rollback refused: check docker ps and the migrations collection, then fix forward or restore the dump, see docs/runbooks/deploy-and-rollback.md (AR-28, DV-33)"
    return 3
  fi
  if [[ -e "$MIGRATING_FILE" ]]; then
    error "$MIGRATING_FILE exists: a migrate run may have changed data and its outcome is unknown; automatic rollback refused: check the migrations collection, then fix forward or restore the dump, see docs/runbooks/deploy-and-rollback.md (AR-28, DV-33)"
    return 3
  fi
  refuse_contract_rollback "$sha" "$failed" || return $?
  export RELEASE_SHA="$sha"
  log "Restoring the previous compose file, Caddyfile and env files"
  note_env_changes "$BACKUP_DIR"
  copy_sets "$BACKUP_DIR" "$APP_DIR"
  # No migrations on the way back (AR-28, DV-33).
  log "Rolling back to $sha: pulling frontend and backend"
  dc pull frontend backend || return 2
  if ! replace_and_wait; then
    error "Rollback to $sha failed"
    return 2
  fi
  record_release "$sha"
  log "Rolled back to $sha"
}

main() {
  local command="${1:-}" sha="${2:-}" previous="${3:-}" # for prune and rollback: the second SHA
  # A stdout or stderr that is closed (not just a broken pipe) would hand its descriptor number to
  # the first file this script opens, so its output would land in the record. Make it /dev/null.
  { : >&1; } 2>/dev/null || exec >/dev/null
  { : >&2; } 2>/dev/null || exec 2>/dev/null
  cd "$APP_DIR"
  case "$command" in
    prepare)
      prepare
      ;;
    deploy)
      if ! is_sha "$sha"; then
        error "Usage: release.sh deploy <full 40-character commit SHA>"
        return 1
      fi
      deploy "$sha"
      ;;
    rollback)
      if ! is_sha "$sha" || ! is_sha "$previous"; then
        error "Usage: release.sh rollback <previous SHA> <failed SHA> (full 40-character commit SHAs)"
        return 1
      fi
      rollback "$sha" "$previous"
      ;;
    prune)
      if ! is_sha "$sha"; then
        error "Usage: release.sh prune <full 40-character commit SHA> [<previous SHA>]"
        return 1
      fi
      prune "$sha" "$previous"
      ;;
    *)
      error "Usage: release.sh prepare | deploy <sha> | rollback <previous> <failed> | prune <sha> [<previous>]"
      return 1
      ;;
  esac
}

# The script arrives on stdin (`bash -s`), so nothing it runs may read stdin: bash has read up to
# this line once main runs, and main's stdin is /dev/null.
main "$@" </dev/null
