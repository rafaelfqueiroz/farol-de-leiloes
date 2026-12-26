# Procedures

How AI agents do the work in this repository that follows fixed steps: reviewing a pull request, and planning and delivering board work. Each procedure and each reviewer brief is written once, here, in words that fit any coding-agent harness. A harness adds only a thin wrapper, which points at the file here.

A procedure says what has to happen and in what order. How a harness does it (which command starts it, how it spawns a reviewer, which of its settings ask the owner) is in the wrapper. The rules behind the procedures are in the [guidelines](../guidelines/README.md): DV-38 and SC-33 for reviews, DV-39 for plans, DV-40 for task levels and models.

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
- that a plan review works in a read-only session: the reviewer must be able to read the wiki clone made for it outside the repository, and `gh` needs the network for the issue and the board.
