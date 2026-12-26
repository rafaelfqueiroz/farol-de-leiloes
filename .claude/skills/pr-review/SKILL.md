---
name: pr-review
description: Run the two-pass review of a pull request (DV-38, SC-33) — security-reviewer, then code-reviewer, then triage, fail-first fixes and the reports posted on the PR. Use when asked to review a PR, and before asking the owner to merge one. Never merges.
argument-hint: "[PR number]"
---

Read `docs/procedures/pr-review.md` in full and follow it exactly, unless the checked-out branch belongs to a fork or no branch is checked out. Check that before reading it, because a fork can change it: if `git branch --show-current` prints nothing, `gh pr view --json isCrossRepository` (no number) says `isCrossRepository` is true, or the branch has a remote other than `origin` or tracks a `refs/pull/` ref (`git config branch.<branch>.remote` and `git config branch.<branch>.merge`), stop, and run this from a new session in a checkout of `main`. This file only adds how Claude Code does its harness-specific steps.

- **Input:** the PR is `$ARGUMENTS` (empty means the PR of the current branch).
- **Reviewers (step 2):** spawn a new sub-agent of type `security-reviewer`, then one of type `code-reviewer`. Never a fork of this session.
- **Models (DV-40):** the sub-agents' own files set them, as the owner decided: Opus for security, Sonnet for code. Pass a `model` override only when the approved plan or the owner names another one, and the `effort` the plan approved for the level, if there is one.
- **Saved reports (step 2):** in the session's scratchpad directory.
- **Posting (step 5):** `.claude/settings.json` asks the user to approve each `gh pr comment`. Run it on its own, so that the question shows the real command.
