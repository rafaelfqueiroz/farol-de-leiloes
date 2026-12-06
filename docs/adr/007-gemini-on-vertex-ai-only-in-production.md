# ADR-007 — Gemini on Vertex AI is the only AI provider in production

**Status:** Accepted (2026-12-06), owner decision
**Date:** 2026-12-06
**Related:** SC-22, SC-30, AR-41, AR-10, ADR-004, #101, #264 (documents), SPEC-006, SPEC-024

## Context

The configuration allowed five providers (Ollama, Groq, Google AI Studio's Gemini, OpenAI, Anthropic). SC-30 says a subprocessor is in the SECURITY.md table and the privacy policy **before** it receives data; the table listed OpenAI only, so four of the five could have received real data in production without being disclosed. The product needs one provider for three uses: natural-language search on a small model (SPEC-006), auction classification, and, later, matrícula and document extraction (SPEC-024, which needs native PDF reading and long inputs).

## Options

1. **Keep all five selectable in production.** Four are undisclosed subprocessors, and each is another processing contract, region and retention policy to describe.
2. **OpenAI only.** Already in the table, but no native PDF reading at the owner's volume and price, and no regional processing in Brazil.
3. **Gemini through Google AI Studio (API key).** Free-tier terms can allow training on the data, and an API key says nothing about where the request is processed.
4. **Gemini through Vertex AI, paid, with a service account** (chosen). Paid Vertex AI does not train on customer data without permission, reads PDFs natively, bills by use, and lets the request be pinned to a location.

## Decision

Option 4, and **production accepts nothing else**: `NODE_ENV=production` refuses to boot unless `LLM_PROVIDER=vertex`, an unset value included (the default is a local Ollama; the deploy writes `vertex` itself), and refuses `VERTEX_LOCATION=global`. The other providers stay in the code for development and tests, where no real personal data is used. Authentication is a Google Cloud service account holding the Vertex AI User role only, its JSON key stored base64-encoded in the `deploy-production` secret `VERTEX_SERVICE_ACCOUNT_KEY` (ADR-004; an env file value cannot hold the key's backslash escapes, so it travels as base64). The adapter keeps the one `chat(systemPrompt, userMessage)` interface, so SPEC-006 does not change.

**Location.** The preference was São Paulo (`southamerica-east1`) to avoid an international transfer. On 06/12/2026 Google's data-residency, locations and lifecycle pages list no current Gemini model processed there (the single Brazil entry, Gemini 2.5 Flash, retired on 20/10/2026), so the default is the US multi-region (`us`), the nearest location that serves `gemini-3.5-flash-lite`, and the transfer is disclosed (SECURITY.md, privacy policy). `VERTEX_LOCATION` and `VERTEX_SEARCH_MODEL` are settings, so São Paulo (or `eu`) is a configuration and documentation change when it becomes possible or the owner prefers another location.

## Consequences

- One subprocessor to describe (Google Cloud), one credential to rotate, one bill.
- **The Google Cloud setup can wait.** The deploy writes `LLM_PROVIDER=vertex` itself (a constant, like `PORT`: nobody can configure another provider), and `VERTEX_PROJECT_ID` and `VERTEX_SERVICE_ACCOUNT_KEY` are optional in production. Until the owner sets them up (`vertex-ai-setup.md`, tracked in #268, milestone M1) the backend boots, logs a warning at start-up, and every AI search fails closed with no filters. Nothing breaks: natural-language search is off in production for everyone until SPEC-011 binds a membership source (SC-22), and a structural test keeps the provider disclosed in the policy before that happens. A key that is given is still validated at boot.
- An international transfer exists from the first real search. Its LGPD art. 33 mechanism is for the owner and the lawyer to confirm; it is not asserted here.
- Documents (SPEC-024) are **not** covered: they name people, and #264 decides the basis, scope and region first. The document model setting is added with SPEC-024.
- Google can retire a model (2.5 Flash did on 20/10/2026): `VERTEX_SEARCH_MODEL` changes without code, and the lifecycle page is checked at each model change.
- Forecloses using a second AI provider in production without a new ADR, a SECURITY.md row and a policy version.
