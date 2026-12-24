# Architecture Decision Records

Spec Decision Logs (`DL-NNN-nn`) record **product** decisions. ADRs record **technical** decisions taken during implementation that the specs did not anticipate (DEVELOPMENT §10).

Write one when a choice is hard to reverse, contradicts a guideline, adds a dependency that overlaps a canonical one, or is one a future reader would otherwise reopen (DV-31). Never edit a decided ADR — supersede it with a new one and link both ways (DV-32).

Files are `NNN-short-title.md`, numbered in order, starting from the template below.

| ADR | Title | Status |
|---|---|---|
| [001](001-in-house-mongodb-migrations-runner.md) | In-house MongoDB migrations runner | Accepted |
| [002](002-hosting-and-environments.md) | Hosting, environments and backups | Accepted; runtime secrets superseded by [004](004-production-configuration-from-github.md), "no transactions" by [006](006-database-transactions.md) |
| [003](003-reaching-caixa-from-the-vps.md) | Reaching Caixa from the production VPS | Proposed |
| [004](004-production-configuration-from-github.md) | Production configuration from the GitHub environment | Accepted |
| [005](005-office-subscriptions-on-stripe.md) | Office subscriptions on Stripe: the provider is the source of truth | Accepted |
| [006](006-database-transactions.md) | MongoDB transactions, and a replica set in every environment | Accepted |
| [007](007-gemini-on-vertex-ai-only-in-production.md) | Gemini on Vertex AI is the only AI provider in production | Accepted |
| [008](008-email-through-amazon-ses.md) | E-mail is built in this repository and sent through Amazon SES over SMTP | Accepted |
| [009](009-parse5-for-reading-caixa-pages.md) | parse5 reads Caixa pages | Accepted |

## Template

```markdown
# ADR-NNN — Title

**Status:** Proposed | Accepted | Superseded by ADR-NNN
**Date:** YYYY-MM-DD
**Related:** SPEC-NNN, AR-nn, #issue

## Context
What forced a decision.

## Options
What was considered, and what breaks under each.

## Decision
What was chosen.

## Consequences
What this makes easy, what it makes hard, what it forecloses.
```
