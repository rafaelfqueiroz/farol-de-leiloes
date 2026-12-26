---
name: orchestrate
description: Plan and deliver work from the project board (project 4), from one issue to a whole milestone. Works out the scope from what is passed (M3, SPEC-011, #326), writes a plan in docs/plans/ from the shared template, has it reviewed and approved by the owner, then runs one session per issue until it is live. Use when asked to implement, plan, manage or resume a milestone, a spec or a board issue. Never starts building before the plan is approved, and never merges without the owner's yes.
---

Read `docs/procedures/orchestrate.md` in full and follow it exactly. This file only adds how Codex does its harness-specific steps.

- **Input:** the scope is in the user's message, as in `$orchestrate M3` (none means resume).
- **Sessions (steps 2 to 5):** this wrapper assumes no tool that lists or starts sessions. Say so, then give the owner the filled-in brief to paste into a new session, started on the model and effort approved in step 1, or run the issues in sequence, one branch at a time.
- **Plan review (step 4):** spawn the custom agent `plan-reviewer`, a new one every time. It inherits this session's sandbox, so nothing in its file makes it read-only: run it from a session started with `sandbox_mode = "read-only"`, or tell the owner that nothing enforced it. A read-only session cannot clone the wiki: clone it first from this one, outside the repository, and name its path in the reviewer's prompt.
- **PR review (step 5):** `$pr-review <PR#>`.
- **Working tasks (step 5, DV-40):** spawn a sub-agent for each, and name in the spawn request both the model and the `model_reasoning_effort` approved for its level. The agent files leave both unset, so without them it runs on this session's.
- **Merging and comments (step 6):** this repository configures no approval for single commands in Codex. Ask the owner in chat before each `gh pr merge`, `gh pr comment` and `gh issue comment`, and wait for the yes.
