# Vertex AI setup (Gemini for the AI search)

Production runs Gemini on Google Cloud Vertex AI and refuses to boot with any other provider ([ADR-007](../adr/007-gemini-on-vertex-ai-only-in-production.md), SC-30, #101). **Agents never create the account, the project, the billing or the key; the owner does, once.** It can wait until the AI search is about to go live (natural-language search is off for everyone until SPEC-011 binds a membership source, SC-22): until then the backend boots, warns at start-up that the AI search is not set up, and every AI search fails closed. Do it before that milestone, and before any real search can reach Google (SC-30).

## One-time setup (owner)

1. **Create a Google Cloud project** for the platform (Console → project picker → New project), for example `farol-dos-leiloes-prod`. Note its **project id** (not its name or number).
2. **Enable billing and a budget alert.** Link a billing account to the project. In Billing → Budgets & alerts → Create budget, scope it to this project, set a monthly amount you accept to lose, and alert at 50%, 90% and 100% to your e-mail ([Google's guide](https://docs.cloud.google.com/billing/docs/how-to/budgets)). A budget alerts, it does not stop spending; the per-account limit on the AI search (`AI_SEARCH_RATE_LIMIT`, SC-04) is what bounds the cost of one account.
3. **Enable the Vertex AI API:** APIs & Services → Library → "Vertex AI API" (`aiplatform.googleapis.com`) → Enable. The console may call it Agent Platform; it is the same API.
4. **Create a service account** (IAM & Admin → Service accounts), for example `farol-ai-search`, and grant it **one role on the project: Vertex AI User** (`roles/aiplatform.user`; the console may label it "Agent Platform User"). No other role, and no owner or editor role.
5. **Create a JSON key** for that service account (Keys → Add key → Create new key → JSON) and keep the downloaded file only as long as the next step takes. If your organisation blocks key creation (the `iam.disableServiceAccountKeyCreation` policy), stop and tell the agent: the credential needs another design.
6. **Put it in the `deploy-production` environment** from your own machine (the value is read from the file, encoded to one line, and never printed):

   ```bash
   base64 -i key.json | tr -d '\n' | gh secret set VERTEX_SERVICE_ACCOUNT_KEY --env deploy-production
   gh variable set VERTEX_PROJECT_ID --env deploy-production --body '<the project id>'
   ```

   Then **delete `key.json`** (`rm -P key.json` on macOS). Leave `VERTEX_LOCATION` and `VERTEX_SEARCH_MODEL` unset to take the defaults (`us`, `gemini-3.5-flash-lite`); set them only together with the SECURITY.md paragraph that records the location.
7. **Check:** `gh secret list --env deploy-production` shows `VERTEX_SERVICE_ACCOUNT_KEY`; the next deploy writes both values and the start-up warning disappears. (`LLM_PROVIDER` is not set by you: the deploy writes `vertex` itself.)

## Decisions that stay with the owner

- **The transfer.** Processing happens in the US multi-region (no current Gemini model is processed in São Paulo, SECURITY.md). Confirm with the lawyer the LGPD art. 33 mechanism and record it in SECURITY.md before real searches reach Google.
- **Zero data retention.** Google may log prompts for abuse monitoring by default; ask your Google account team whether a project-level exception fits ([data governance](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/data-governance)).
- **The privacy policy.** `privacy` 0.3 names Google Cloud (Vertex AI) and takes effect on 30/12/2026. The lawyer's review is recorded separately ([legal-validation.md](legal-validation.md)).

## Rotating the key

Create a second key for the same service account, update the secret as in step 6, redeploy (re-run the latest `deploy.yml` run), check an AI search works, then delete the old key in the console. A rollback restores the configuration the previous release ran with, so redeploy after any rollback that crosses a rotation (ADR-004).

## When the AI search fails

The backend logs `Vertex AI request failed (<status>)` and answers the search with no filters; it logs no text of the search (SC-15). Read the status:

| Status | Likely cause |
| --- | --- |
| 401, 403 | The key was deleted or disabled, the role was removed, or the API is not enabled on the project. |
| 404 | The model id in `VERTEX_SEARCH_MODEL` is retired or not served in `VERTEX_LOCATION` (Google retires models; see the lifecycle page). Set another and redeploy. |
| 429 | Quota. Check the project's quotas in the console. |
| no status | The network between the server and Google, the 15-second timeout, or a key that cannot sign (check the secret). |

Boot fails with `VERTEX_SERVICE_ACCOUNT_KEY: must be the base64 of a Google Cloud service-account JSON key` when the secret is not the base64 of the JSON key file (a pasted file without encoding, or a truncated value).
