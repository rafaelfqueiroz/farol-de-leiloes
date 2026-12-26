# Plan: <SPEC-011 — Advisor Offices, Members & Clients | #326 — title | M3 — Offices & plans>

| | |
|---|---|
| **Scope** | <#11, or label `M3`: #11, #12> |
| **Spec** | <wiki link, or none> |
| **Milestone overview** | <[m3.md](m3.md), or none> |
| **Earlier plans** | <Done plans that the issue, the code or another plan names and that matter here, or none> |
| **Status** | Approved once this file is on `main` <then: In progress · Done, 2027-01-15 · Replaced by (link)> |
| **Checked against** | `main` at `<sha>`, <date> |

<!--
Copy this file; keep every section and its number. Write "None." when a section does not apply, and delete these comments.
Milestone overview: one task row per issue, and section 3 stays short, because each spec gets its own plan.
The repository is public: read "What stays out" in README.md before writing.
-->

## 1. Goal and scope

<Two or three sentences: what people can do once this is live that they cannot do today.>

- **In:** <...>
- **Out:** <what a reader might expect here, and where it is tracked. Milestone overview: issues on hold>
- **Depends on:** <issue, its state, and what it blocks here>
- **Candidates:** <milestone overview only: issues with no milestone that belong here. Not in scope until the owner says so>

## 2. Questions for the owner

<!-- Everything that could not be confirmed from the code, the spec or an earlier decision. No silent assumptions. -->

| # | Question | Options (recommended first) | Blocks | Answer |
|---|---|---|---|---|
| Q1 | <clear on its own, in plain language> | <A, because ...; B, ...> | <T2> | <empty until the owner answers; then the answer and its date> |

## 3. Implementation details

<!-- Say what changes and where, not how each line will read. Cite `path:line` for the code and rule ids for behaviour. -->

### 3.1 Current state

<What exists on `main` today, each point with its `path:line`. Then what the issue's own plan says that is no longer true.>

### 3.2 Backend

<Modules, services and jobs, with who may call each. Endpoints: method, path, who may use it, errors.>

### 3.3 Data and migrations

<Collections, fields and indexes; owner scoping (AR-11, AR-16). Each migration: what it does, expand or contract (AR-28), and whether it can be undone.>

### 3.4 Frontend

<Pages, components and states. Frames needed (DS-30), and whether each is approved, with its link.>

### 3.5 Security and privacy

<Access rules, isolation (AR-12, TS-13), limits, personal data and the LGPD inventory (SC-25).>

### 3.6 Tests

<What proves each risky part, and at which level (TESTING.md). Critical modules at 100% branches (TS-24).>

## 4. Tasks

<!-- One row = one PR, small enough to review in one sitting. In a milestone overview, one row = one issue.
The PR that delivers a task ticks it: put [x] in the first column and the PR number in the last. The first one also changes the plan's status to In progress. The board holds the live status. -->

| Done | Task | Issue | What it delivers | Rules | Depends on | Level | PR |
|---|---|---|---|---|---|---|---|
| [ ] | T1 | #11 | <...> | <BR-011-01 to 04> | None | <Light, Standard or Deep; in an overview, "own plan" for an issue that gets one> | |
| [ ] | T2 | #11 | <...> | <BR-011-05> | T1, Q1 | <Standard; exception: model, effort, and why its level's model does not fit> | |

**Models on <the harness in use>:** the cheapest that meets each level. The owner approves this table with the plan (DV-40).

<!-- Only the levels the work uses, the review passes and mechanical work included. A task that needs another model says so in its Level cell. -->

| Level | Used for | Model and effort | Cost reason |
|---|---|---|---|
| Light | <searches, formatting, running the checks, commit messages> | <model, effort> | <...> |
| Standard | <T1, T2, the code pass> | <model, effort> | <...> |
| Deep | <the security pass> | <model, effort> | <...> |

**Order:** <what runs first, what can run in parallel, and why>

## 5. Rollout

| Task, or the owner's issue | Migration | Can it be undone? | Backup first? | Owner's steps | New settings and their default |
|---|---|---|---|---|---|
| T1 | <0024, additive> | <yes, redeploy the previous release> | <no> | <none> | <`OFFICES_ENABLED`, off> |
| <#268> | None | - | No | <create the Google Cloud project, before T3> | None |

**How we know it works in production:** <what to check after each deploy>

## 6. Rule coverage

<!-- Every business rule and acceptance criterion of the spec appears once. For an issue with no spec, use its own "done" points. In a milestone overview: one row per issue, with a link to its plan once it exists. -->

| Rule or criterion | Task | Proven by |
|---|---|---|
| BR-011-01 | T1 | <the kind of test, then its path once it exists> |
| BR-011-09 | Not here | <moved to #16, because ...> |

## 7. Decision log

<!-- Newest last. Never rewrite a row: add a new one that replaces it. A product rule also changes the spec (DV-21); a choice that is hard to reverse also gets an ADR (DV-31). -->

| Date | Decision | Alternatives considered | Who |
|---|---|---|---|
| <2027-01-05> | <...> | <...> | <owner, or the session and its PR> |

## 8. Others

- **Risks:** <what could go wrong, and what would show it early>
- **Follow-ups filed:** <#NNN: why it is not part of this>
- **Notes:** <anything a new session needs that does not fit above>
