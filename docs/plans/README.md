# Plans

How each piece of board work will be built: one file per milestone, spec or issue, all written from [TEMPLATE.md](TEMPLATE.md). The [orchestrate procedure](../procedures/orchestrate.md) writes and follows them (DV-39).

**A plan on `main` is approved.** The owner approves it by merging its pull request, with each task's level and the model and effort proposed for each level (DV-40), and until then it is only a proposal. Any session can pick the work up from here: read the plan, take the first task that is not ticked and has nothing left to wait for, and claim it with a draft PR before starting ([orchestrate procedure](../procedures/orchestrate.md), step 5). If an older PR already claims it, leave it alone.

## Files

| Scope | File |
|---|---|
| Milestone overview | `m3.md` |
| Spec | `spec-011.md` |
| Any other issue | `issue-326.md` |

## Status

| Status | Meaning | Who sets it |
|---|---|---|
| Approved | On `main`, and no task delivered yet | The owner, by merging the plan's PR |
| In progress | At least one task is on `main`, and some are still open | The first PR that delivers a task. For a milestone overview, the first PR that delivers a task of any of its issues |
| Done, with the date | Everything is delivered and checked | The PR that closes the issue or the milestone |

A plan delivered by a single PR goes straight from Approved to Done. A plan that is not Done can also be replaced: its status then links to the new one.

## Rules

- **Same sections, same order**, in every plan. A section that does not apply says "None."
- **Nothing guessed.** Code is cited as `path:line` at the commit in the header, and behaviour by its rule id. Anything else is a question for the owner.
- **Reviewed before it is approved**, by a new [plan reviewer](../procedures/reviewers/plan.md) that did not write it. Where the harness cannot start one, DV-39 says what the author does instead.
- **Short.** Aim for one page for an issue, and for what a person can read in ten minutes for a spec. Link to the spec and the guidelines instead of repeating them.
- **Kept up to date by the work.** The PR that delivers a task ticks it, updates the status and logs its decisions. New tasks, a changed migration or rollout, a changed model or effort (DV-40), or a dropped rule need the owner's yes first.
- **The board has the live status of each issue**, the spec has the behaviour, and the plan has the path. When a plan and a spec disagree, the spec wins (DV-21).
- **A Done plan is never changed.** It stays here as a source of knowledge: what was built, why, and which PRs did it. The PR that marks it Done is the last one to touch it, so check it is complete and true before that merge. A fix, a correction or new work gets a new issue with its own plan, which links to the old one.
- **Read a Done plan only when something points to it**: the code, another plan or an issue names it, and it matters to the work at hand. Never read them all, or search through them, before writing a new plan: they keep growing, and would fill the session's context. A Done plan describes the code as it was then, so check anything you take from it against `main`.

## What stays out

The repository is public. A plan never says that a vulnerability exists on `main` or that one was found (SC-34), whether a production switch is currently on or off, or anything personal, secret or taken from a user's account (SC-16, SC-32). Those go to the owner directly.
