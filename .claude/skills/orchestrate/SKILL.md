---
name: orchestrate
description: Plan and deliver work from the project board (project 4), from one issue to a whole milestone. Works out the scope from what is passed (M3, SPEC-011, #326), writes a plan in docs/plans/ from the shared template, has it reviewed and approved by the owner, then runs one session per issue until it is live. Use when asked to implement, plan, manage or resume a milestone, a spec or a board issue. Never starts building before the plan is approved, and never merges without the owner's yes.
argument-hint: "[M3 | SPEC-011 | #326 | several of them | empty to resume]"
---

Read `docs/procedures/orchestrate.md` in full and follow it exactly. This file only adds how Claude Code does its harness-specific steps.

- **Input:** the scope is `$ARGUMENTS` (empty means resume).
- **Sessions (steps 2 to 5):** in the desktop app, list them with `list_sessions`, start one per issue with `start_session` (a fresh context in its own worktree, with the filled-in brief as its prompt) and send it the owner's answers with `send_message`. In a terminal without those tools, say so and give the owner the brief to paste.
- **Research (step 3):** read-only sub-agents of type `Explore`.
- **Plan review (step 4):** spawn a new sub-agent of type `plan-reviewer` every time, never a fork. Its own file sets its model.
- **PR review (step 5):** `/pr-review <PR#>`.
- **Issue sessions' model (step 1):** pass the model and effort approved for them to `start_session`.
- **Working tasks (step 5, DV-40):** start a sub-agent for each, with both the `model` and the `effort` approved for its level. The reviewers' own files set their model: override it only when the plan names another.
- **Merging (step 6):** `.claude/settings.json` asks the owner to confirm each `gh pr merge`, and each comment on a PR or an issue.
