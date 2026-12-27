#!/usr/bin/env bash
# Runs a deploy again on a new runner when its connection check could not open the SSH connection
# (#321, DEVELOPMENT §12). Some GitHub runners cannot reach the server at all, so trying again on
# the same one does not help. Used by .github/workflows/deploy.yml:
#
#   bash deploy/retry.sh decide   # the `retry` job: start a new run, or say why not
#   bash deploy/retry.sh guard    # the `deploy` job of a run that `decide` started
#
# Both need GITHUB_REPOSITORY, RELEASE_SHA (this run's commit) and GH_TOKEN for gh. `decide` also
# reads RETRY (the run's `retry` input), DEPLOY_RESULT (the deploy job's result), DEPLOY_STEP (the
# outcome of its Deploy step) and UNREACHABLE (`true` when deploy/connect.sh gave up on a connection
# that never opened).
#
# The new run is a workflow_dispatch of `main`, never a re-run: a re-run keeps its old commit and
# could deploy it over a newer one. It starts only while main is still at this run's commit; a newer
# commit has its own run, which the concurrency group starts when this one ends. `guard` checks main
# again in the new run, before it touches the server: GitHub does not guarantee the order in which
# runs enter a concurrency group, and a newer one replaces a waiting one, so a push arriving at the
# very moment of the dispatch could leave the older commit as the one that runs.
set -euo pipefail

: "${GITHUB_REPOSITORY:?set GITHUB_REPOSITORY to owner/name}"
: "${RELEASE_SHA:?set RELEASE_SHA to the commit of this run}"

# Automatic new runs after the first one.
readonly MAX_RETRIES=2
readonly RUNS=$((MAX_RETRIES + 1))
readonly RUNBOOK='"The job cannot connect" in docs/runbooks/deploy-and-rollback.md'

fail() {
  echo "::error::$1; see $RUNBOOK"
  exit 1
}

# main's head commit; fails when it cannot be read as a full commit SHA.
main_head() {
  local sha
  sha="$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq .object.sha)" || return 1
  [[ "$sha" =~ ^[0-9a-f]{40}$ ]] || return 1
  printf '%s\n' "$sha"
}

decide() {
  local retry="${RETRY:-0}" head
  # The job's `if:` checks the result and UNREACHABLE too; checking again here is deliberate, so a
  # looser condition in the workflow cannot start a run.
  if [[ "${DEPLOY_RESULT:-}" != failure ]]; then
    echo "Nothing to retry: the deploy job did not fail"
    return 0
  fi
  if [[ "${UNREACHABLE:-}" != true ]]; then
    echo "Not retried: the failure was not a connection that never opened"
    return 0
  fi
  if [[ "${DEPLOY_STEP:-}" != skipped ]]; then
    echo "Not retried: the Deploy step had started (outcome: ${DEPLOY_STEP:-unknown})"
    return 0
  fi
  [[ "$retry" =~ ^[0-9]{1,2}$ ]] || fail "Not retried: the retry input is not a count"
  retry=$((10#$retry))
  if ((retry >= MAX_RETRIES)); then
    fail "The server could not be reached and the deploy is not retried again ($RUNS runs in all); main is ahead of production"
  fi
  head="$(main_head)" || fail "Not retried: main's head commit could not be read; main may be ahead of production"
  if [[ "$head" != "$RELEASE_SHA" ]]; then
    echo "::notice::main has moved to $head: this commit is not retried, the newer commit's run deploys it. If no newer Deploy run is queued or running, run Deploy on main"
    return 0
  fi
  gh workflow run deploy.yml --repo "$GITHUB_REPOSITORY" --ref main -f "retry=$((retry + 1))" ||
    fail "The new Deploy run could not be started; main is ahead of production"
  echo "::notice::The server could not be reached: started a new Deploy run on main, attempt $((retry + 2)) of $RUNS, which waits for this run to end"
}

guard() {
  local head
  head="$(main_head)" ||
    fail "main's head commit could not be read; this run deploys nothing and nothing was changed on the server"
  if [[ "$head" != "$RELEASE_SHA" ]]; then
    fail "main has moved to $head since this retry was started; this run deploys nothing and nothing was changed on the server. If no newer Deploy run is queued or running, run Deploy on main"
  fi
  echo "main is still at this run's commit"
}

case "${1:-}" in
  decide) decide ;;
  guard) guard ;;
  *)
    echo "usage: retry.sh decide | guard" >&2
    exit 2
    ;;
esac
