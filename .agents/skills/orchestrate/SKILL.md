---
name: orchestrate
description: Plan and deliver work from the project board (project 4), from one issue to a whole milestone. Works out the scope from what is passed (M3, SPEC-011, #326), writes a plan in docs/plans/ from the shared template, has it reviewed and approved by the owner, then runs one session per issue until it is live. Use when asked to implement, plan, manage or resume a milestone, a spec or a board issue. Never starts building before the plan is approved, and never merges without the owner's yes.
---

Read `docs/procedures/orchestrate.md` in full and follow it exactly. This file only adds how Codex does its harness-specific steps.

- **Input:** the scope is in the user's message, as in `$orchestrate M3` (none means resume).
- **Sessions (steps 2 to 5):** this wrapper assumes no tool that lists or starts sessions. Say so, then give the owner the filled-in brief to paste into a new session, started on the model and effort approved in step 1, or run the issues in sequence, one branch at a time.
- **Plan review (step 4):** a sub-agent inherits its session's sandbox, so the owner opens a session for each review. Clone the wiki first from this one, outside the repository: a read-only session cannot. Then give the owner the exact reviewer prompt of step 4, with the clone's path, to paste into a new session in this checkout, started with `sandbox_mode = "read-only"` on the model and effort approved in step 1, with the instruction to spawn a new `plan-reviewer` with it and return its report unchanged. The owner pastes the report back here. Only if that is impossible may the review run in this session: tell the owner that read-only was not enforced.
- **PR review (step 5):** `$pr-review <PR#>`.
- **Working tasks (step 5, DV-40):** spawn a sub-agent for each, and name in the spawn request both the model and the `model_reasoning_effort` approved for its level. The agent files leave both unset, so without them it runs on this session's.
- **Merging and comments (step 6):** this repository configures no approval for single commands in Codex. Ask the owner in chat before each `gh pr merge`, `gh pr comment` and `gh issue comment`, and wait for the yes.
