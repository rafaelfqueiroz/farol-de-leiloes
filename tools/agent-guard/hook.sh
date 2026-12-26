#!/bin/sh
# DV-19: starts the agent guard for both coding-agent harnesses, with the call as JSON on stdin.
# POSIX sh. Exit code 0 lets the call through, and only an "allow" from hook.mjs gives it. Everything
# else exits with 2, which refuses the call: the guard's own refusal, or a guard that cannot answer.
# The command in each harness's configuration refuses the call when this file is missing.

folder=${0%/*}

stop() {
  echo "The agent guard $1" >&2
  echo "This is not a refusal of the command itself: no command runs until the guard works (DV-19)." >&2
  exit 2
}

version=
read -r version 2>/dev/null <"$folder/../../.node-version"

# Where Node is usually installed, for a harness whose PATH lacks it: nvm (this repository's version,
# then any from 20 on), Homebrew, the system's own folder, Volta, fnm and asdf.
nvm=${NVM_DIR:-$HOME/.nvm}/versions/node
folders="$nvm/v$version/bin:$nvm/v[2-9][0-9].*/bin:/opt/homebrew/bin:/usr/local/bin"
folders="$folders:$HOME/.volta/bin:$HOME/.local/share/fnm/aliases/default/bin"
folders="$folders:$HOME/Library/Application Support/fnm/aliases/default/bin"
folders="$folders:$HOME/.asdf/installs/nodejs/[2-9][0-9].*/bin"
# For the tests only: other folders to look in, separated by colons.
folders=${AGENT_GUARD_NODE_FOLDERS-$folders}

find_node() {
  command -v node && return
  IFS=:
  # Unquoted: the shell splits the list at the colons and expands the patterns in it.
  for candidate in $folders; do
    if [ -f "$candidate/node" ] && [ -x "$candidate/node" ]; then
      echo "$candidate/node"
      return
    fi
  done
  return 1
}

[ -f "$folder/hook.mjs" ] ||
  stop "could not start: $folder/hook.mjs is missing. Restore tools/agent-guard/."
node=$(find_node) ||
  stop "could not start: Node is not on PATH, nor in the usual install folders. Install Node $version, or put it on the PATH of the program that runs the agent."

answer=$("$node" "$folder/hook.mjs")
status=$?
[ "$status" -eq 0 ] && [ "$answer" = allow ] && exit 0
# hook.mjs has said why.
[ "$status" -eq 2 ] && exit 2
stop "failed: $node $folder/hook.mjs ended with exit code $status and no answer. Restore tools/agent-guard/ if a file is missing or changed, and report the error above to the owner."
