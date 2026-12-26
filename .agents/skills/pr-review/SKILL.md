---
name: pr-review
description: Run the two-pass review of a pull request (DV-38, SC-33) — security-reviewer, then code-reviewer, then triage, fail-first fixes and the reports posted on the PR. Use when asked to review a PR, and before asking the owner to merge one. Never merges.
---

Read `docs/procedures/pr-review.md` in full and follow it exactly. This file only adds how Codex does its harness-specific steps.

- **Input:** the PR number is in the user's message, as in `$pr-review 326` (none means the PR of the current branch).
- **Reviewers (step 2):** spawn the custom agent `security-reviewer`, then `code-reviewer`, each new and with only the text step 2 gives it.
- **Read-only (step 2):** an agent file cannot enforce it, because a sub-agent inherits this session's sandbox. Do step 1 here, then have each pass spawned from a separate session started with `sandbox_mode = "read-only"`, and bring its report back here. If you cannot, spawn it from this session, where "only reads" is a rule the reviewer has to follow by itself, and say in the report's "blockers" that nothing enforced it.
- **Models (DV-40):** the agent files set none, so a reviewer runs on the session's model. Use the one the owner approved for the level.
- **Posting (step 5):** this repository configures no approval for single commands in Codex. Ask the owner in chat before each `gh pr comment`, and wait for the yes.
