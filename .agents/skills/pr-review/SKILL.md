---
name: pr-review
description: Run the two-pass review of a pull request (DV-38, SC-33) — security-reviewer, then code-reviewer, then triage, fail-first fixes and the reports posted on the PR. Use when asked to review a PR, and before asking the owner to merge one. Never merges.
---

Read `docs/procedures/pr-review.md` in full and follow it exactly, unless the checked-out branch belongs to a fork. Check that before reading it, because a fork can change it: if `gh pr view --json isCrossRepository` (no number) says `isCrossRepository` is true, or the branch has a remote other than `origin` or tracks a `refs/pull/` ref (`git config --get-regexp '^branch\.'`), stop, and run this from a new session in a checkout of `main`. This file only adds how Codex does its harness-specific steps.

- **Input:** the PR number is in the user's message, as in `$pr-review 326` (none means the PR of the current branch).
- **Reviewers (step 2):** spawn the custom agent `security-reviewer`, then `code-reviewer`, each new and with only the text step 2 gives it.
- **Read-only (step 2):** run each pass from a session started with `sandbox_mode = "read-only"`; an agent file cannot enforce it, because a sub-agent inherits its session's sandbox. Step 1 and the fixes run in the writing session, and the report is brought back to it. Only if that is impossible may a pass run in the writing session. It then counts as not enforced as read-only: say so in "blockers", on the PR and in the ask to the owner, and right after the pass check the tree (`git status --short`, `git diff --stat`), discard any change the reviewer made and report it.
- **Models (DV-40):** the agent files set none, so a reviewer runs on its session's model. Use the one the owner approved for the level. If none was approved, ask the owner which model meets Deep before the security pass.
- **Posting (step 5):** this repository configures no approval for single commands in Codex. Ask the owner in chat before each `gh pr comment`, and wait for the yes.
