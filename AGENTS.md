# AGENTS.md — Farol dos Leilões

This is the one instruction file for every coding agent, whatever the harness. Codex reads it directly; `CLAUDE.md` only imports it and adds what is specific to Claude Code.

Search, analysis and acquisition management for Caixa real-estate auctions: public search, AI-assisted search, favorites and reminders, advisor offices managing investors' acquisition journeys, and subscription plans.

- `backend/` — NestJS API on MongoDB (port 3000)
- `frontend/` — Next.js App Router with MUI (port 3001)
- Product: [PRD and specs](https://github.com/rafaelfqueiroz/farol-de-leiloes/wiki) (wiki) · work: [project board](https://github.com/users/rafaelfqueiroz/projects/4) · one issue per spec

## Guidelines — read before changing code

The rules live in [`docs/guidelines/`](docs/guidelines/README.md). Read the doc that governs the change before starting it, and cite rule ids (`AR-`, `DV-`, `TS-`, `SC-`, `DS-`, and spec `BR-NNN-nn`) in code comments, commits and PRs.

| Doc | Read it when |
|---|---|
| [ARCHITECTURE.md](docs/guidelines/ARCHITECTURE.md) | Adding a module, collection, endpoint, job, config value, or touching money or dates |
| [DEVELOPMENT.md](docs/guidelines/DEVELOPMENT.md) | Always — conventions, agent rules, git/PR flow, CI, definition of done |
| [TESTING.md](docs/guidelines/TESTING.md) | Writing or changing any behaviour (i.e. always) |
| [SECURITY.md](docs/guidelines/SECURITY.md) | Auth, permissions, owned data, payments, uploads, AI, scraping, any personal data |
| [DESIGN.md](docs/guidelines/DESIGN.md) | Any frontend change; a new or re-laid-out page needs an approved frame first (DS-30) |

Approved plans for board work: [`docs/plans/`](docs/plans/README.md), written and run with the [orchestrate procedure](docs/procedures/orchestrate.md) (DV-39). Step-by-step procedures for agents: [`docs/procedures/`](docs/procedures/README.md), which says how each harness runs them; what a harness enforces by itself is in its wrapper there and in DV-19. Technical decisions: [`docs/adr/`](docs/adr/README.md). Incidents: [`docs/runbooks/`](docs/runbooks/README.md).

## Five rules that carry the most weight

1. Owned data only through the owner-scoped repository, with an isolation test (AR-12, TS-13).
2. Money is never a JS `number` — `Decimal128` / `decimal.js` / strings over JSON (AR-17).
3. No personal or client data in logs, errors, Sentry or AI prompts (SC-15, SC-22).
4. `domain/` imports no framework; critical modules at 100% branch coverage (AR-05, TS-24).
5. Caixa is scraped politely and undisguised — no stealth or evasion (SC-24).

## Agent rules (DEVELOPMENT §6)

- Run package scripts on the host: `npm run check`, `test`, `test:integration`, `test:isolation`, `test:cov`, `test:smoke`. Databases come from Testcontainers only (DV-17); `test:integration` and `test:isolation` need Docker running, and without it stop with "Docker is required" — report it, never point tests at a local database.
- **Never start the apps on the host** (`start:dev`, `dev`, `start`) — the developer runs them; E2E uses `npm run test:e2e` (DV-18).
- Never read, print or edit `.env` files; never touch the developer's local database (DV-19).
- A command the agent guard refuses is forbidden in every spelling: do what its message says ([what it refuses](docs/procedures/README.md#the-agent-guard), DV-19).
- Logging: NestJS `Logger` only, never `console.*` (AR-45).
- Done means `npm run check` passes in every package touched — the pre-push hook enforces it (DV-37) — and affected docs are updated in the same PR (DV-20, DV-29). Never bypass hooks with `--no-verify` (TS-30).
- Out-of-scope findings become issues on the board, not silent PR growth (DV-23).
- Before asking the owner to merge, run the [PR review procedure](docs/procedures/pr-review.md): security then code review, findings fixed test-first, reports on the PR (DV-38, SC-33).
- After a PR is merged, fast-forward the local `main`, changing nothing else in that checkout; never discard local work to do it, and report what blocks it ([the steps](docs/procedures/orchestrate-merge-and-deploy.md#update-the-local-main), DV-41).

## Context Engineering (Main Agent Discipline)

Where the harness can delegate to sub-agents, the main agent is an **orchestrator**, not a worker. Where it cannot, the same agent does the work in sequence and keeps its context small: it summarises results and never pastes large output.

**Main agent role:** Coordinate files, spawn sub-agents, process
summaries, communicate with the user, elaborate plans.

**Main agent NEVER:** Explores the codebase broadly, implements code
changes, runs builds/tests, processes large command output.
All of these get delegated to sub-agents.

When a procedure step says to fix, run checks or push, that step is still done: the main agent has a sub-agent do it where it can.

### Sub-agent Communication Protocol

- Every prompt ends with: "Return a structured summary with these exact fields:"
- Never ask a sub-agent to "return everything"
- Target 10-20 lines of actionable info per result. This does not apply to a reviewer's or plan reviewer's report, which follows the format in its own brief ([`docs/procedures/reviewers/`](docs/procedures/README.md))
- Chain sub-agents: pass only relevant fields between them

#### Required Response Fields by Task Type

**Code exploration / research agents:**
- `files_changed`: List of file paths read or relevant to findings
- `summary`: 1-3 sentence description of what was found
- `key_findings`: Bulleted list of actionable facts (max 10)
- `blockers`: Any issues, missing dependencies, or ambiguities found
- `suggested_approach`: Recommended next step based on findings

**Implementation agents (write code):**
- `files_changed`: List of file paths created or modified
- `changes_summary`: 1-line description per file changed
- `tests_needed`: Whether new/updated tests are required and for what
- `dependencies_added`: Any new packages installed (name + version)
- `migration_needed`: Whether DB schema changes require migration steps
- `breaking_changes`: Any API or interface changes that affect other modules

**Test / validation agents:**
- `pass_fail`: PASS or FAIL
- `total_tests`: Number of tests run
- `failures`: List of failing test names with 1-line error description
- `coverage_delta`: Whether coverage increased/decreased (if available)
- `suggested_fixes`: For failures, recommended fix per failing test

**Build / lint agents:**
- `pass_fail`: PASS or FAIL
- `errors`: List of errors with file:line and 1-line description
- `warnings`: Count of warnings (list only if < 10)
- `suggested_fixes`: Recommended fix per error

### Model level per task (DV-40)

Every task has a level: Light, Standard or Deep. For planned work, the plan gives each task a level and proposes a model and effort for each level, and the owner approves them with it; ad-hoc work runs on the session's model, except a security review, which is always Deep. The levels and the full rule are DV-40 in [DEVELOPMENT.md §6](docs/guidelines/DEVELOPMENT.md#rules-for-ai-coding-agents).
