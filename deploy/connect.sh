#!/usr/bin/env bash
# Checks that the deploy job can open its SSH connection, before a step that changes the server (#302, DEVELOPMENT
# §12). Some GitHub runners cannot open it at all. It runs only `true` there, so trying again is
# safe; no release.sh command is ever run or repeated here.
#
#   SSH_CONFIG=<file> API_URL=https://api.<host> bash deploy/connect.sh
#
# Retried: a connection that never opened (ssh exits 255 saying it could not reach the port or
# resolve the name). Never retried: anything after that (the host key or the deploy key refused, a
# connection cut off, the command failing). The config forces IPv4: runners have no IPv6 route, and
# a second, IPv6 attempt would hide why the IPv4 one failed. The run log is public, so ssh's own
# message is never printed: it can carry the server's name or address (SC-16).
#
# When it gives up on a connection that never opened, and only then, it writes `unreachable=true` to
# the step's outputs. The deploy workflow reads it only from the first check, and then runs again on
# new runners (#321, deploy/retry.sh).
set -euo pipefail

: "${SSH_CONFIG:?set SSH_CONFIG to the ssh config file}"
: "${API_URL:?set API_URL to https://<api-host>}"
# Seconds to wait before each new attempt: one attempt more than the list is long. With the
# config's ConnectTimeout of 20 s the default takes at most about 3 minutes.
read -r -a delays <<<"${CONNECT_DELAYS:-15 30 60}"
readonly ATTEMPTS=$((${#delays[@]} + 1))

# 0 connected, 1 the connection never opened (retry), 2 anything else (do not retry).
# Leaves a fixed or system-error text, with no host or address, in $reason.
attempt_once() {
  local rc=0 errors line
  errors="$(ssh -F "$SSH_CONFIG" farol true 2>&1 >/dev/null)" || rc=$?
  errors="${errors//$'\r'/}"
  if ((rc == 0)); then
    reason=connected
    return 0
  fi
  if ((rc != 255)); then
    reason="connected, but the probe command failed with exit code $rc"
    return 2
  fi
  while IFS= read -r line; do
    if [[ "$line" =~ ^ssh:\ connect\ to\ host\ .+\ port\ [0-9]+:\ ([A-Za-z\ ]+)$ ]]; then
      reason="${BASH_REMATCH[1]}"
      return 1
    fi
    if [[ "$line" == "ssh: Could not resolve hostname "* ]]; then
      reason="the server's name did not resolve"
      return 1
    fi
  done <<<"$errors"
  case "$errors" in
    *"Host key verification failed"* | *"HOST IDENTIFICATION HAS CHANGED"*)
      reason="the server's host key is not the pinned one (DEPLOY_KNOWN_HOSTS)"
      ;;
    *"Permission denied"*) reason="the server refused the key (DEPLOY_SSH_KEY)" ;;
    *"during banner exchange"*) reason="the port answered, but no SSH banner in time" ;;
    *"kex_exchange_identification"*) reason="the connection was closed before the SSH banner" ;;
    *) reason="ssh failed, and not a connection that never opened" ;;
  esac
  return 2
}

# Tells a dropped port 22 apart from a server this runner cannot reach at all. Status code only.
report_https() {
  local code
  code="$(curl -4 --silent --output /dev/null --write-out '%{http_code}' --max-time 10 \
    --proto '=https' -- "${API_URL%/}/api/health")" || true
  [[ "$code" != 000 ]] || code=""
  echo "HTTPS (port 443) from this runner over IPv4: ${code:-no answer}"
}

reason=""
for ((attempt = 1; attempt <= ATTEMPTS; attempt++)); do
  status=0
  attempt_once || status=$?
  echo "SSH attempt $attempt of $ATTEMPTS over IPv4: $reason"
  if ((status == 0)); then
    exit 0
  fi
  if ((status == 2)); then
    echo "::error::SSH to the server failed: $reason. Not retried; see docs/runbooks/deploy-and-rollback.md"
    exit 1
  fi
  if ((attempt < ATTEMPTS)); then
    sleep "${delays[attempt - 1]}"
  fi
done
report_https
if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
  echo "unreachable=true" >>"$GITHUB_OUTPUT"
fi
echo "::error::Could not open the SSH connection to the server after $ATTEMPTS attempts; see docs/runbooks/deploy-and-rollback.md"
exit 1
