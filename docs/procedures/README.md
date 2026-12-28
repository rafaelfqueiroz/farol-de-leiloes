# Procedures

How AI agents do the work in this repository that follows fixed steps: reviewing a pull request, and planning and delivering board work. Each procedure and each reviewer brief is written once, here, in words that fit any coding-agent harness. A harness adds only a thin wrapper, which points at the file here.

A procedure says what has to happen and in what order. How a harness does it (which command starts it, how it spawns a reviewer, which of its settings ask the owner) is in the wrapper. The rules behind the procedures are in the [guidelines](../guidelines/README.md): DV-38 and SC-33 for reviews, DV-39 for plans, DV-40 for task levels and models, DV-41 for the local `main` after a merge.

## Run one

| Procedure | Shared file | Claude Code | Codex | Any other harness |
|---|---|---|---|---|
| Review a PR in two passes | [pr-review.md](pr-review.md) | `/pr-review <PR#>` ([wrapper](../../.claude/skills/pr-review/SKILL.md)) | `$pr-review <PR#>` ([wrapper](../../.agents/skills/pr-review/SKILL.md)) | Read the file and follow it |
| Plan and deliver board work | [orchestrate.md](orchestrate.md), with [orchestrate-session-brief.md](orchestrate-session-brief.md) and [orchestrate-merge-and-deploy.md](orchestrate-merge-and-deploy.md) | `/orchestrate <M3, SPEC-011 or #326>` ([wrapper](../../.claude/skills/orchestrate/SKILL.md)) | `$orchestrate <M3, SPEC-011 or #326>` ([wrapper](../../.agents/skills/orchestrate/SKILL.md)) | Read the file and follow it |

The procedures start the reviewers. To run one by itself, ask for it by name.

| Reviewer brief | Shared file | Claude Code sub-agent | Codex custom agent | Any other harness |
|---|---|---|---|---|
| Security and races | [reviewers/security.md](reviewers/security.md) | [`security-reviewer`](../../.claude/agents/security-reviewer.md) | [`security-reviewer`](../../.codex/agents/security-reviewer.toml) | Read the brief in a fresh context and follow it |
| Correctness and quality | [reviewers/code.md](reviewers/code.md) | [`code-reviewer`](../../.claude/agents/code-reviewer.md) | [`code-reviewer`](../../.codex/agents/code-reviewer.toml) | Read the brief in a fresh context and follow it |
| Implementation plan | [reviewers/plan.md](reviewers/plan.md) | [`plan-reviewer`](../../.claude/agents/plan-reviewer.md) | [`plan-reviewer`](../../.codex/agents/plan-reviewer.toml) | Read the brief in a fresh context and follow it |

## Rules

- **A wrapper never restates or changes a step.** It starts with the path of its shared file, then says only what is specific to its harness. To change a step, change the file here, and every harness follows. The one exception is the fork check in the `pr-review` wrappers: a fork could have removed it from the shared file.
- **The shared files name no coding model and no harness feature that a step depends on.** Work has a level (DV-40), and a step that needs something a harness may not have says what to do without it.
- **A change here, to a guideline (`docs/guidelines/`), to a wrapper or to an instruction file (`AGENTS.md`, `AGENTS.override.md`, `CLAUDE.md`) changes how agents behave.** It is reviewed like code, even though it is Markdown (DV-38).

`backend/test/structural/agent-procedures.spec.ts` checks what a script can: every wrapper exists, starts with its shared file and stays short; the wrapper folders hold nothing else; each reviewer keeps the name it is started by and, in Claude Code, no editing tool; every link here, in the guidelines and in the files that lead here works; no coding model or model vendor is named here.

## Add a harness

1. Write one wrapper per row of the two tables, in the place the harness reads. Copy the shape of an existing one.
2. State plainly what the harness cannot do, such as keeping a reviewer read-only or asking before a comment is posted, and what to do instead.
3. Add the harness to the table in `backend/test/structural/agent-procedures-check.ts`, and a column to the tables above.
4. List below what you could not try.

## The agent guard

Both harnesses ask one script before they run a shell command or an MCP tool (DV-19). It refuses:

1. starting the apps on the host: the `start*` and `dev` package scripts, and the programs behind them (DV-18);
2. bypassing the git hooks: `--no-verify`, `git commit -n`, `HUSKY=0`, and setting or unsetting `core.hooksPath`, for one command (`-c`) or with `git config` (TS-30);
3. `gh pr merge --admin`, and a `gh api` call that merges, writes to `main` or changes its protection: the merge endpoints, the `main` ref, a file commit to `main`, branch protection, rulesets, and the GraphQL mutations that do the same (DV-27). Reads and other writes, such as comments, issues and board fields, pass;
4. any push to `main` (DV-27);
5. every force-push, to any branch (DV-19);
6. the MongoDB command-line clients, a local `mongodb://` address, any MongoDB MCP server, and the backend scripts that write to the database the env file names (`migrate`, `grant-admin`, `plans:upsert`, `legal:record-validation`, `offices:pass-ownership`) with the programs behind them (DV-19, DV-17);
7. any command given an env file other than `.env.example`, `--env-file` included, unless the program only names it or asks about it: `ls`, `test`, `stat`, `find`, `echo`, `printf`, `git check-ignore`, `git ls-files`, `git status` (DV-19). A pattern or a message that mentions one is text, and passes;
8. a recursive search that prints lines of the env files of a folder: `grep -r` in the repository root, `backend/` or `frontend/`, and `rg` there when it is told to read both hidden and ignored files (`-uu`, or `--hidden` with `--no-ignore`) (DV-19). A glob or a list in braces that matches one of those folders counts as that folder: `*` or `**/*` in the root, `{backend/src,frontend}`. In those folders a glob such as `.*` or `.e*` counts as an env file, in any search (rule 7). It passes when its filters leave every env file out: `--include='*.ts'` before any `--exclude`, `--exclude='.env*'`, `-g '!.env*'`, `-t ts` for `rg`. It passes too when it prints only names, counts or nothing: `-l`, `-c`, `-q`, `rg --files`. But a search for names (`-l`, `-L`, `-c`, `rg --files`) is refused when another command would open those files: when its output is piped to `xargs`, `parallel` or a `while read` loop, or when it is inside `$(…)` or backticks. Use `git grep -l … | xargs …` there. One whose output goes through `wc` passes. `--exclude=.env` alone does not cover `.env.local`.

For a search, use `git grep` or a plain `rg`: env files are ignored by git and hidden, so `git grep` skips them, and so does `rg` unless it is told to read both kinds. `rg --hidden` alone still skips the ignored ones, and `rg --no-ignore` alone the hidden ones. A `grep -r` in a subfolder, such as `backend/src`, passes too.

The refusal names the rule and what to do instead. Do that, and never look for another spelling. If the refusal is wrong, tell the owner.

**Where it lives.** `tools/agent-guard/decide.mjs` holds the decision, `search.mjs` knows which searches print lines of env files, `github-api.mjs` which `gh api` calls change `main`, `shell.mjs` splits a command the way a shell does, `hook.mjs` connects them to a harness, and `hook.sh` finds Node and starts it. Claude Code runs the hook from `.claude/settings.json`, for the tools `Bash`, `Monitor` (background commands) and `mcp__*`; Codex from `.codex/hooks.json`. The deny rules in the first and `.codex/rules/project.rules` cover only the plain forms. They match the beginning or the shape of a command, so they may still refuse a dry run or the `--help` of such a form, such as `git push --force -n`, which the script allows.

**To add a rule,** first add its commands, refused and allowed, to `backend/test/structural/agent-guard.spec.ts` and see them fail. Then change `decide.mjs`. Add the plain form to both harness files only if it can be said there without catching anything else but a dry run or `--help` of it. `agent-guard-wiring.spec.ts` asks the script about sample commands of each of those rules.

**Known limits.** It is a safety net, not a security boundary. Claude Code's documentation says the same of its Bash rules, and Codex's calls hooks "a useful guardrail, not a complete enforcement boundary". It judges the text of one command, and does not see all that the shell would do with it:

- **Folders.** It can tell the folder of a `cd`, a `git -C` or a path given to a search when that is a literal path, `~`, `$PWD`, `$(pwd)`, `$(git rev-parse --show-toplevel)`, a variable given one of these earlier in the command, or the variable of a `for` loop over a list of words (up to 100 turns, nested loops multiplied); and `cd -`, when it knows the folder before. In any other one (`cd "$(mktemp -d)"`, `cd "$(dirname "$0")"`, a variable from outside the command) a recursive search or a bare `git push` is allowed; every other rule still applies. After such a `cd`, a `cd` to an absolute path or the home folder makes the folder known again. It does not follow `popd`, nor the folder options of other programs (`env -C`, `npm --prefix`).
- **Variables, globs and aliases.** It puts in the value of a variable only in those folders and paths, and reads a glob only in the last segment of a path a search is given (rule 8): `cat .*` passes. It does not expand aliases.
- **Text and files.** It does not open a script file or the file a request body comes from, look for env files in inline code, or follow text piped into another program. The one exception is the names a search gives to `xargs`, `parallel` or a loop (rule 8); it misses the ones given to another program (`tar -T -`), saved in a file first, or printed by a search inside a `while` loop or `{ … }` whose whole output is piped.
- **Searches.** Of the tools that walk a folder it follows only `grep` and `rg`: not `find … -exec cat`, `ag`, `ack`, `tar` or `zip`, nor `git grep --no-index`. It does not see a search that starts above the repository.
- **Errors.** A command it cannot parse is allowed, unless a forbidden one came before the part it cannot read. A harness stops the hook after 30 seconds; what it does with the command then was not tested.

**When the guard cannot run,** the call is refused. Only an "allow" from `hook.mjs` lets a command through. With no Node, a missing file in `tools/agent-guard/`, an error in the guard or a call it cannot read, the hook exits with code 2 and a message that says why the guard could not start or failed, how to fix it, and that this is not a refusal of the command itself. The command in each harness's configuration does the same when `hook.sh` is missing. A tool call with no command in it still passes. Do not work around that message: fix the cause, or tell the owner. Codex's documentation gives exit code 2 as the way a hook refuses a command; that Codex also refuses when the hook could not start was not tested.

**Node, once per machine:** `hook.sh` looks for `node` on the `PATH` the harness gives it, then in the usual folders of nvm (the version in `.node-version` first), Homebrew, `/usr/local/bin`, Volta, fnm and asdf. On a machine where it finds none, agents can run no shell command until Node is installed or on the hook's `PATH`.

**Codex, once per machine:** trust the project, then review and approve the hook with `/hooks`, and again after each change to its definition. The hook and the rules file load only in a trusted project, and the hook runs only once approved.

## Codex: read-only comes from the session

Never add `sandbox_mode` to a file in `.codex/agents/`: Codex ignores it there, so it would only look like protection. Its [page on sub-agents](https://learn.chatgpt.com/docs/agent-configuration/subagents.md) says:

- "Subagents inherit the parent turn's current sandbox and approval settings", and "A custom agent file can't replace those settings."
- "Custom agent instructions can ask an agent to avoid edits, but they don't create a separate read-only sandbox."
- `sandbox_mode`, `approval_policy`, `model_provider` and `mcp_servers` "don't override the parent configuration when placed in a custom agent file."

So a pass is read-only only when the session that spawns the reviewer is. The owner opens that session and carries the prompt and the report, as the [`pr-review`](../../.agents/skills/pr-review/SKILL.md) and [`orchestrate`](../../.agents/skills/orchestrate/SKILL.md) wrappers say.

## Not verified on a running Codex

The Codex wrappers were written from its documentation, and no procedure has been run with them yet:

- that `$pr-review` and `$orchestrate` load the wrapper, and that the agent then reads the shared file;
- that a custom agent is spawned by the name in its file, with a fresh context;
- that a sub-agent runs on the model and `model_reasoning_effort` its spawn request names. The same page says a spawn request can name both, that a value in the agent's file would win over it, and that naming only a model resets the effort to that model's default;
- that a review works in a read-only session: `gh` needs the network, and unit tests may need to write temporary files;
- that a plan review works in a read-only session: the reviewer must be able to read the wiki clone made for it outside the repository, and `gh` needs the network for the issue and the board;
- that the agent guard is asked and its refusal shown: the hook was run only with sample input, and the rules file was not checked with `codex execpolicy check`;
- that Codex applies rules and hooks inside a sub-agent: its documentation does not say so;
- that a session can fast-forward the local `main` after a merge (DV-41): git writes to `.git`, and to another folder when `main` is checked out there, which the session's sandbox may not allow. The step says what to do then.

The Claude Code hook too was tried only by feeding it sample input, not in a live session.
