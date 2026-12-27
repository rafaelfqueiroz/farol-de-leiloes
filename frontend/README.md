# Farol dos Leilões — frontend

Next.js 16 App Router with MUI 7 and next-intl (pt-BR only), served on port 3001. Application data comes from the NestJS API (port 3000) through BFF route handlers under `app/api/`, which forward to the backend via `lib/backend.ts`. One browser navigation goes to the backend directly: the Google sign-in redirect in `app/components/account/GoogleSignInButton.tsx`; every data call, the search and its option lists included, goes through the BFF.

Guidelines: [ARCHITECTURE](../docs/guidelines/ARCHITECTURE.md), [DESIGN](../docs/guidelines/DESIGN.md), [DEVELOPMENT](../docs/guidelines/DEVELOPMENT.md), [TESTING](../docs/guidelines/TESTING.md), [SECURITY](../docs/guidelines/SECURITY.md).

## Requirements

- Node.js 24.22.2 (`.node-version` and `engines`; DV-05)
- The backend running on port 3000 (see `backend/README.md`)
- Git hooks: run `npm install` once at the repository root (husky and lint-staged)

## Setup

1. `npm ci`
2. `cp .env.example .env.local` and adjust (see [Environment](#environment))

## Running

- Development server: `npm run dev` (port 3001)
- Production build and server: `npm run build`, then `npm start` (port 3001; requires a build first)
- Container: `Dockerfile` builds a standalone image (`output: 'standalone'` in `next.config.ts`) that runs `node server.js` as a non-root user on port 3001. `NEXT_PUBLIC_*` values are build arguments; server-only values come from the runtime environment.

Agents never start the applications (DV-18); the developer runs them.

## Scripts

| Script         | Behaviour                                                                    |
| -------------- | ---------------------------------------------------------------------------- |
| `dev`          | `next dev -p 3001`                                                           |
| `build`        | `next build`                                                                 |
| `start`        | `next start -p 3001`                                                         |
| `typecheck`    | `tsc --noEmit`                                                               |
| `test`         | `vitest run` (all projects, no coverage)                                     |
| `test:cov`     | `vitest run --coverage`; thresholds in `vitest.config.ts`                    |
| `lint`         | `eslint .`; fails on new violations and on suppressions that no longer occur |
| `lint:fix`     | `eslint . --fix --pass-on-unpruned-suppressions`                             |
| `lint:prune`   | `eslint . --prune-suppressions` (shrinks `eslint-suppressions.json`)         |
| `format`       | `prettier --write .`                                                         |
| `format:check` | `prettier --check .`                                                         |
| `check`        | `typecheck` + `lint` + `format:check` + `test`                               |

`npm run check` is the definition of done (DV-20). The pre-push hook runs it in every package a push changes (DV-37), so it is also the gate before a push.

E2E tests: `npm run test:e2e` runs Playwright (`e2e/`, `playwright.config.ts`) against its own Compose stack (`e2e/compose.e2e.yml`), which it builds, seeds and tears down; Docker must be running, and `npx playwright install chromium` once. See TESTING §6.

## Environment

`lib/env.ts` is the only module that reads `process.env` (AR-42). Every variable it reads is listed with a comment in `.env.example`; `test/structural/env-example.test.ts` fails when the two differ (AR-44).

| Variable                       | Scope              | Default                          | Notes                                                                                                                    |
| ------------------------------ | ------------------ | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `NEXT_PUBLIC_AUCTIONS_API_URL` | Public, build time | `http://localhost:3000`          | Backend origin the browser reaches. Inlined into the bundle.                                                             |
| `NEXT_PUBLIC_SITE_URL`         | Public, build time | `https://faroldosleiloes.com.br` | Canonical origin for metadata, sitemap and robots. Set it to `http://localhost:3001` locally.                            |
| `NEXT_PUBLIC_SENTRY_DSN`       | Public, build time | unset (Sentry inert)             | Sentry DSN (public by design, SC-16). Events are scrubbed of bodies, headers, cookies, queries and users (AR-47, SC-15). |
| `BACKEND_API_URL`              | Server only        | `NEXT_PUBLIC_AUCTIONS_API_URL`   | Backend origin for route handlers, SSR and the sitemap. Set it when the server reaches the backend by a private address. |

- Values have no trailing slash and no `/api`.
- An empty value counts as unset.
- `publicEnv` is safe to import anywhere. `serverEnv()` throws when called in the browser (AR-42).
- No variable here is a secret. Secrets belong in the backend.

## Security headers

`next.config.ts` applies host-only HSTS (`max-age=15552000`, six months), `X-Frame-Options: DENY`,
`X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` and an explicit
CSP to every response (SC-17). Serve production through HTTPS; browsers honor HSTS over HTTPS.
HSTS does not include subdomains or preload: subdomains have not been audited for HTTPS support.

The addresses of the links in a message that carry a token are answered with
`Referrer-Policy: no-referrer` and `X-Robots-Tag: noindex, nofollow` (SC-15): `/avisos/cancelar`, `/api/unsubscribe/:path*`,
`/reset-password/:token` and `/verify-email/:token`. `/reset-password` and `/verify-email` carry no
token and keep the site-wide headers. The referrer policy belongs to the document, so it holds until
the next full page load, also after the app moves to another screen. The app's `fetch` calls, in the
default mode, still send the site's `Origin`, which the BFF checks (see Session cookie). A
state-changing call therefore goes through such a `fetch`, never a form the browser posts by itself
or `sendBeacon`, which can send `Origin: null` under this policy.

`proxy.ts` generates a fresh 128-bit nonce and replaces caller-supplied nonce/CSP headers on every
path, including missing API/asset URLs that may render the HTML 404. Next's runtime scripts,
MUI's color-scheme script and Emotion styles share that
nonce. Only style attributes allow `unsafe-inline`, because MUI uses them for positioning and CSS
variables; scripts never allow `unsafe-inline` or `unsafe-eval`. Connections are limited to this
origin and the configured public API/Sentry origins; property images may load over HTTPS.

Reading request headers in the root layout makes HTML dynamic. Do not cache HTML in a CDN: it
would reuse a nonce. The property page (`/auction/[code]`) is `force-dynamic` and reads the API with
`cache: 'no-store'` on every request, with a 5 s timeout (BR-005-23); it is never revalidated. Two
other reads still use the Next data cache, independently of HTML rendering: the sitemap's code list
revalidates hourly (`app/sitemap.ts`) and the search page's last-update stamp every 5 minutes
(`app/(shell)/search/page.tsx`).
The proxy leaves `Cache-Control` to Next: dynamic HTML and errors are not stored, while icons,
brand images, robots and the sitemap retain their normal caching. JSON-LD is a non-executable
data block; escaping `<` protects its contents without a nonce.
Development sends this same policy as `Content-Security-Policy-Report-Only`, because Next's
development diagnostics require eval; production enforces `Content-Security-Policy`.

## BFF

`lib/backend.ts` is server-only. It is the one place route handlers reach the backend.

- `backendFetch(path, init)` calls `${BACKEND_API_URL}/api${path}`. The path must start with `/`.
- `proxyToBackend(request, path, { auth, query, startsSession })` forwards the request method and raw body (none for GET and DELETE) and only the `Authorization: Bearer` header, which it builds from the session cookie (the browser's own `Authorization` header and cookies are never forwarded), and the caller's `X-Forwarded-For` chain (`lib/forwarded-for.ts`: Caddy's chain unchanged when every entry is a valid IP address and there are at most 5, otherwise none), so the backend's per-origin limits (SC-04) see the browser and not the BFF. The AI search route (`app/api/chat`) forwards the chain the same way; the sitemap and the cached auction page are not per-caller and forward none. It sends `Content-Type: application/json` when there is a body.
- `auth: true` without a session cookie answers 401 `UNAUTHENTICATED` without calling the backend. A backend 401 never touches the cookie (see Session cookie).
- Every answer of an `auth: true` or `startsSession: true` route carries `Cache-Control: no-store`; a public route's answer is left alone.
- `startsSession: true` (login, register, the Google exchange and complete) moves the backend's `accessToken` into the session cookie and answers the browser without it (`{ user }`, or `{ status, user }`). A first Google sign-in (`terms_required`) sets no cookie.
- A state-changing request (POST, PUT, PATCH, DELETE) from another origin is answered 403 `FORBIDDEN` before anything else, without calling the backend (see Session cookie).
- The backend's JSON answer passes through with its status, unchanged (AR-38). A non-JSON error status (a gateway page, an empty 5xx) becomes 502 `BACKEND_UNAVAILABLE`. A network failure also becomes 502 `BACKEND_UNAVAILABLE`.
- Logs carry the route, the error name and the message only, never a body, header or token (SC-15).

### Session cookie (SC-02)

The session token lives only in an `httpOnly`, `SameSite=Lax`, `Path=/` cookie that the route handlers set; browser JavaScript never sees it, and nothing in `localStorage`, `sessionStorage` or a URL holds it (`test/structural/session-token.test.ts` enforces this).

- `lib/session-cookie.ts`: the cookie is `__Host-farol_session` (with `Secure`) in production and `farol_session` otherwise, because a `__Host-` cookie cannot be set over plain http. It lasts 7 days, like the session (BR-001-18). Production reads only the `__Host-` name; development reads either.
- `POST /api/auth/logout` ends the session on the backend (best effort) and always clears the cookie. It is the only thing that clears it: a data request's 401 `UNAUTHENTICATED` does not. The BFF is stateless and cannot know which cookie the browser holds when a slow answer comes back, so a late 401 for an old session would wipe the cookie of a newer sign-in (BR-001-18). The dead cookie is `httpOnly` and harmless: the backend refuses it, and the next sign-in (login, register, the Google exchange) overwrites it.
- `lib/request-origin.ts`: for POST, PUT, PATCH and DELETE, `Origin` must equal the origin of `NEXT_PUBLIC_SITE_URL`, or `Sec-Fetch-Site` must be `same-origin` when `Origin` is absent. GET is exempt. **Set `NEXT_PUBLIC_SITE_URL=http://localhost:3001` locally**, otherwise every state-changing call from the dev server answers 403 `FORBIDDEN`.
- `lib/api-client.ts` (browser): `apiFetch` and `apiJson` call the same-origin `/api/*` routes with the cookie, turn a failure into an `ApiError` (AR-39) and tell `AuthContext` when a call answers 401 `UNAUTHENTICATED`, so the app signs the user out in one place. For the same reason the client keeps an **auth generation** (`currentAuthGeneration`, `bumpAuthGeneration`): a request notes it when it starts, and a 401 that arrives after the session changed (a sign-in, a sign-out, a newer lookup) is stale and signs nobody out. `AuthContext` bumps it on login, register, logout, a session that ended and every `loadUser`, and ignores the result of a `GET /api/auth/me` that was overtaken the same way; the login and register buttons stay disabled while the first lookup is pending. `AuthContext` derives "signed in" from `GET /api/auth/me`; favourites and reminders load once a user is known.

### Account pages (SPEC-001, issue #1 frames)

- `/register` sends `acceptTerms: true`, the `termsVersion` / `privacyVersion` it showed (read from `GET /api/legal/current` by `useCurrentLegal`; the button stays off until they are known) with the sign-up, and offers "Entrar com Google". The form's rules are `lib/forms/register-form.ts` (Zod). A 409 `TERMS_VERSION_OUTDATED` says "Os documentos mudaram", re-reads the versions and clears the box; nothing was created. `/login` shows the refusals of BR-001-14, BR-001-15 and BR-001-08 in its alert.
- `/auth/callback` trades the single-use code for the session. For a person with no account yet the BFF answers `terms_required`, and the page keeps the code in memory (it was stripped from the URL) and asks for the terms (`TermsAcceptance`, the same block as `/register`): "Aceitar e criar conta" calls `POST /api/auth/google/complete { code, acceptTerms: true, termsVersion, privacyVersion }` (the BFF sets the cookie like the exchange); "Recusar e cancelar" calls `POST /api/auth/google/cancel` and ends on "Cadastro cancelado" (nothing stored). An expired code at completion is "O tempo para aceitar acabou" with "Entrar com o Google"; `TERMS_VERSION_OUTDATED` keeps the pending sign-up and asks again. Any other failure is the "Não foi possível entrar com o Google" screen.
- `/profile` edits name and phone only and sends `{ name, phone }` to `PATCH /api/auth/profile`; the e-mail is shown read-only for every account (BR-001-26). A Google-only account sees "Criar senha" instead of "Alterar senha". CPF, birth date, sex and address are neither shown nor collected, and the backend no longer stores them (erased by migration `0011-erase-legacy-profile-fields`, owner decision on issue #10, 2026-11-23, BR-010-06).
- **Return page** (SPEC-005 BR-005-03, `lib/safe-redirect.ts`): `/login`, `/register` and `/verify-email` take `?next=`, a same-site path (with its query) that `safeNextPath` accepts, and go there once signed in. The Google round trip keeps it in `sessionStorage` under `farol.signInReturn` (`lib/sign-in-return.ts`), read and removed by `/auth/callback`. An e-mail sign-up signs in and goes straight to `next` (or `/`); it keeps `next` in `localStorage` under `farol.emailLinkReturn` (`lib/email-link-return.ts`: the path and the time kept, valid for 24 h like the link, removed when used) so the confirmation link, opened later or in another tab, shows "E-mail confirmado" with a button back to that page (else `/search`). Both keys hold a path only, never a credential (SC-02), validated on write and on read.
- The shell's `banner` slot holds `components/account/EmailVerificationBanner`: the one warning for an account whose e-mail is not confirmed, with "Reenviar link" (`POST /api/auth/resend-verification`); it re-checks `GET /api/auth/verification-status` when the tab is shown or focused, so it goes after the person confirms in another tab. The guarded features' 403 `EMAIL_VERIFICATION_REQUIRED` is "nothing to show" for the favourites, reminders and saved-filters loads (`isEmailVerificationRequired`); their forms show its catalogue text.

### Support and account administration (SPEC-009, issue #9 frames)

- `/support` (`app/(shell)/support/`, public; `components/support/`): the FAQ (draft text, no prices or limits: it links to `/plans`), the contact, whose address comes from `GET /api/support/contact` (the backend's `SUPPORT_EMAIL`; never written in the web app, a structural test holds it), the request card (visitor, unconfirmed, checking, session check failed, form, sent) and "Minhas solicitações" with the withdrawal of the data-access permission. The form's rules are `lib/forms/support-request-form.ts` (the API's limits, measured the way it measures).
- `/admin/accounts[/[id]]` and `/admin/support[/[id]]` (`components/admin/`), admin only through `RequireAdmin`. Search terms are never in a page address or in storage (SC-15): "Voltar para a busca" restores them from memory (`last-search.ts`). Everything a person typed is a text node (`PlainText`), never HTML (BR-009-11).
- A deactivated account (BR-009-20): the sign-in page shows its own notice for `ACCOUNT_DEACTIVATED` (password, or `/login?error=` from Google). A live session refused for it answers 401 `UNAUTHENTICATED` with `context.reason: 'ACCOUNT_DEACTIVATED'`; `lib/api-client.ts` tells `AuthContext` (`onAccountDeactivated`), which asks `/api/auth/me` again, clears the cookie only if it is still refused for that reason (SECURITY SC-02), holds the calls that start a session meanwhile (`holdSignInsUntil`) and loads that sign-in page (`lib/deactivated-session.ts`).
- BFF routes added: `GET /api/support/contact` (public), `GET /api/support/mine`, `POST /api/support/mine/[id]/withdraw-data-access`, `GET /api/admin/accounts` (`q`, `page`, `pageSize`), `GET /api/admin/accounts/[id]`, `POST /api/admin/accounts/[id]/deactivate|reactivate`, `GET /api/admin/support-requests` (`status`, `page`, `pageSize`), `GET /api/admin/support-requests/[id]`, `POST /api/admin/support-requests/[id]/close|grant`. Routes with an id use `proxyRecordToBackend`: anything but an ObjectId is `NOT_FOUND` without a call.

### Daily Caixa import (SPEC-004, issue #4 frame)

- `/admin/imports` (`components/admin/ImportRunsPage.tsx`), admin only through `RequireAdmin` (and the same screen if the API answers 403): the Import Runs, newest first, 20 a page, read-only. BFF route `GET /api/admin/import-runs` (`page`, `pageSize`). A table that scrolls inside its card from a 720 px content width (`DataTable`'s `wide` variant), cards below it.
- "Motivos da falha" is catalogue text chosen by the failure code (`adminImports.reasonText`, `components/admin/import-run-view.ts`), never exception text (SC-15). `test/structural/import-catalogue.test.ts` reads the backend's lists of outcomes and codes and fails for one without a text.

### Public search (SPEC-005, issue #5)

- `/favorites` (`app/(shell)/(authenticated)/favorites/page.tsx`): the existing `FavoritesView` on its own signed-in page, any plan tier; `/search?view=favorites` redirects to it permanently (`next.config.ts`), and `robots.txt` disallows it.
- BFF routes added: `GET /api/auctions/options/cities`, `GET /api/auctions/options/property-types`, `GET /api/auctions/neighborhoods`, `GET /api/auctions/last-update` and `GET /api/auctions/[code]/matricula-link` (signed-in only, `no-store`). `GET /api/search` forwards every SPEC-005 filter, the sort and the page, with repeated keys for the list filters. `GET /api/auctions/[code]` answers 404 for a code that is not 6 to 20 digits without calling the backend.
- `/search` (`app/(shell)/search/page.tsx`, **public**: the folder is the switch, like `/plans`; `test/structural/search-route-group.test.ts` holds it): a server component that reads when the last daily update finished (`GET /auctions/last-update`, unthrottled, so no caller address is forwarded) and renders the client `components/search/SearchView` inside `Suspense` with the skeleton of the frame. There is no server rendering of results: they load in the browser through `/api/search`, so SC-04's per-address limit counts the person. The URL is the only state (`lib/search-query.ts`: `parseSearchParams` reads it, dropping what is invalid; `changeSearch` writes it, starting again from page 1; `toPageQuery` is its one canonical form), so a search can be shared and Back works. The page writes the address with `history.pushState` (the App Router follows it, so `useSearchParams` updates at once and a filter does not ask the server for the page again). The filters are `SearchFilterFields` inside `FilterPanel` (a column that applies at once; on a phone a dialog that applies on "Ver N imóveis", whose number is a debounced `pageSize=1` call on the draft). Cities, neighborhoods and property types come from the BFF option routes through `search-options.ts` (one cached lookup per address; a city change keeps only the neighborhoods that still belong to its cities, BR-005-09). The natural-language box is not on this page (owner decision e); `app/api/chat` stays for the advisor box that returns with SPEC-006.
- **Saved filters** (a signed-in account): "Filtros salvos" (`SavedFiltersPicker`) is the first thing in the panel, in the column and in the phone dialog, where choosing one fills the draft; "Salvar filtro" (`SaveFilterDialog`) sends every filter and the sort in the API's shapes (`saved-filter-search.ts`: lists as lists, money and the discount as strings). A stored filter comes back as saved, so applying one goes through `parseSearchParams` and silently drops what the search refuses. A visitor who uses "Salvar filtro" or a heart gets the `AccountPrompt` and returns to the same filtered URL (`next`).
- **Saved-filter alerts** (SPEC-008 BR-008-14, BR-008-15; frames "Filtros salvos" and "Salvar filtro", choices 4A, 5A, 6A): each row of `/saved-filters` (`SavedFilterRow`) ends with `SavedFilterAlerts`, the switch "Avisar sobre novidades" with a badge ("Alertas ligados" / "desligados") and a caption (the Brasília day it was turned on, no count of properties). It sends `PATCH /api/saved-filters/[id]/alerts` `{ enabled }` through the BFF (`SavedFiltersContext.setFilterAlerts`); the switch shows the position asked for and is held with "Salvando" while the request runs, the row shows the new state only from the API's answer, and a failure puts the switch back with its reason in the row (generic; 400 `VALIDATION_FAILED`, the stored criteria the search no longer takes, which also holds the switch; 429, ten switches a minute per account). A saved filter answered without `alertsEnabled` reads as off. The list reads the notification preferences **once** (`useNewPropertiesEmailOff`, only when some filter has alerts on, never per row) and, with the `SAVED_FILTER_NEW_PROPERTIES` e-mail notice off, warns in each row with alerts on and links to `/profile/notifications`; a failed read shows no warning. `SaveFilterDialog` has an unchecked "Avisar sobre novidades deste filtro": ticked, it creates the filter and then turns its alerts on; if that second request fails the filter stays saved and the dialog offers "Tentar de novo", which repeats only the second request.

### Privacy and data rights (SPEC-010, issue #10 frames)

- Public pages `/termos` and `/privacidade` (`app/(shell)/`, guest top bar for a visitor) are server components: `lib/legal-server.ts` reads the version in force from `GET /api/legal/current` and `LegalDocument` renders its Markdown into React elements (`lib/legal-markdown.ts`: headings, paragraphs, lists, tables, emphasis, code, links; **no HTML and no `dangerouslySetInnerHTML`**, raw tags are text, a link is kept only when it is http(s) or mailto). Only the current version has a page; older ones stay in the API as proof of acceptance. `SiteFooter` (Termos de uso, Política de privacidade, Suporte) ends every shell page, the form screens (`AuthFormPage`) and the landing.
- **One gate for the consent dialog**: `components/account/AccountConsentGate` (root layout, inside the providers) decides from `AuthContext` whether `TermsReacceptanceDialog` opens (non-dismissible; when `/api/auth/me` says `termsAcceptanceRequired`, or **any** call answers 403 `TERMS_ACCEPTANCE_REQUIRED`, which `lib/api-client.ts` notices in one place via `onTermsAcceptanceRequired`). It steps aside on `/termos`, `/privacidade`, `/profile/privacidade` and `/conta-encerrada`, which the API keeps reachable under a pending version (DL-010-03). `/api/auth/me` reports a pending version only while the API enforces it (`TERMS_ENFORCEMENT_ENABLED`), so with enforcement off the re-acceptance dialog never opens. After accepting, `/api/auth/me` is read again and nothing refused earlier is retried.
- `/profile/notifications` (`app/(shell)/(authenticated)/profile/notifications`, `components/notifications/`; SPEC-008 BR-008-02, BR-008-05, BR-008-07): the notification preferences. `GET`/`PUT /api/notifications/preferences` through the BFF; each optional notice is a switch that saves at once (only the changed event, e-mail the one channel; the switch is held while saving, rolled back with an inline error on failure and with the "muitas vezes" notice on 429). Only the three events of the approved frame have a row (the API's Radar and journey events are ignored); the three `locked` account notices are text with "Sempre enviado". The phrase "preferências de notificação" of the reminders texts links here (`PreferencesLink`). `RequireAuthentication` sends a visitor to `/login?next=<page asked for>` (read from `window.location` in its effect, so no Suspense boundary; `withNext` keeps only a same-site path; after a chosen sign-out, `AuthContext.signedOutByChoice`, it goes to the plain `/login`).
- `/profile/privacidade` (`app/(shell)/(authenticated)/profile/privacidade`, `components/privacy/`): acceptances (table; cards below `sm`; Brasília time, the zone said once in the header), "Seus dados" (`GET /api/privacy/my-data`; a section the API cut says so and points to the export), the export (queued is looked at every 5 s through `GET /api/privacy/exports?page=1&pageSize=1` for up to 10 minutes, in a polite status region; "Baixar" asks for the 60-second link and the **browser** opens it in a new tab only when it is https, `lib/safe-url.ts`; the link is never kept or logged) and the deletion, through `ConfirmDialog` (DS-27).
- **Deleting the account**: `POST /api/privacy/delete-account` carries exactly one proof, `{ password }` or `{ googleCode }`, and `confirm: true` (`lib/forms/delete-account-form.ts`). The BFF clears the session cookie, and the UI goes to `/conta-encerrada`, only on the exact answer (200 with `{ closed: true }`); any other 2xx is answered 502 `BACKEND_UNAVAILABLE` and changes nothing; a refusal (wrong password, `TOO_MANY_ATTEMPTS`, a stale code) keeps the session. The browser then goes to the public `/conta-encerrada`.
- **Google re-authentication** (accounts that sign in only with Google): the dialog's "Confirmar com o Google" starts `GET {API}/api/auth/google?intent=reauth`. The API seals the `reauth` intent into the signed OAuth state cookie (SC-02), so the callback starts **no session** and redirects to `/profile/privacidade?reauth=<one-time code>` (`?reauthError=<CODE>` when refused). The start asks Google for `prompt=login`, so Google shows its own login even with a live Google session (a normal sign-in sends no such option; the residual weakness is in SECURITY SC-02). `ReauthReturnCapture`, the first thing in the root layout, reads the code and replaces the history entry before any request or guard runs (so a failed snapshot or a gone session leaves it nowhere; `lib/reauth-return.ts` keeps it in memory only, and the page sends no Referer meanwhile), then the dialog reopens with "Confirmado há instantes" and sends it as `googleCode`. The code is single use and lasts 60 seconds; an `INVALID_GOOGLE_CODE` asks for a new confirmation.
- BFF routes added: `GET /api/legal/current` (public), `POST /api/privacy/accept`, `GET /api/privacy/acceptances`, `GET|POST /api/privacy/whatsapp-consent` (called by no screen, see below), `GET /api/privacy/my-data`, `GET|POST /api/privacy/exports`, `GET /api/privacy/exports/[id]/download` (the id must be an ObjectId, `lib/object-id.ts`; the answer is the JSON `{ url, expiresInSeconds }` and the browser navigates), `POST /api/privacy/delete-account`. `GET /api/legal` and `GET /api/legal/:type/:version` are not used by the UI and have no route.
- **No WhatsApp consent** (BR-010-27): while the WhatsApp channel does not exist, sign-up, the privacy page and the sign-in show no request, switch or dialog, and the web app sends no `whatsappConsent` and calls no consent route. The BFF route `/api/privacy/whatsapp-consent` stays so a page loaded before this change keeps working, and for SPEC-025, which brings the request back with the channel.

Example: `app/api/search/route.ts` forwards the SPEC-005 filter, sort and page parameters it knows (list filters as repeated keys; anything else is dropped) and calls `proxyToBackend(request, '/auctions', { query })`.

AI search (members of an office with the advisor plan in effect or in grace, #220, D-64; the box is unlocked by the `advisor` persona of `/api/auth/me`, UX only): `app/api/chat/route.ts` answers 401 without a session cookie, then calls the backend's `/ai/extract-params` with the session's `Authorization` (the backend refuses an account outside such an office with 403 `PLAN_NOT_ALLOWED`, a read-only office with 403 `OFFICE_READ_ONLY`, a description over its maximum with 400 and an account over its limit with 429; every answer carries `Cache-Control: no-store`), then `/auctions` with the extracted filters. Until SPEC-011 binds a real `MEMBERSHIP_SOURCE` (`access.module.ts` binds `NoMembershipSource`), no account is an office member, so the natural-language search is off in production for everyone (fail closed). The language model lives in the backend (`backend/src/ai`); its provider is chosen by `LLM_PROVIDER` there (production runs Gemini on Vertex AI only, #101).

## Errors and i18n

- The backend answers errors as `{ code, context }` (AR-37, AR-38).
- `readApiError(response)` in `lib/api-error.ts` turns a failed response into an `ApiError`. A body that is not `{ code, context }` becomes `UNKNOWN`.
- `useApiErrorMessage()` returns the pt-BR text for an error: `errors.<CODE>` in `messages/pt-BR.json`, with the context interpolated (AR-39). An unknown code shows `errors.UNKNOWN`.
- The frontend produces two codes itself: `UNKNOWN` and `BACKEND_UNAVAILABLE` (`FRONTEND_ERROR_CODES`). `UNAUTHENTICATED` comes from the BFF.
- `test/structural/error-catalogue.test.ts` reads `backend/src/common/errors/codes.ts` and fails when a backend code has no `errors.<CODE>` message (AR-39).
- Locale is pt-BR only (`i18n/config.ts`); there is no locale routing.
- Every user-facing string comes from `messages/pt-BR.json` through `useTranslations` / `getTranslations` (DS-20, AR-52); `react/jsx-no-literals` and a copy-props selector in `eslint.config.mjs` fail the build on a literal, with no suppressions. Keys are typed (`i18n/app-config.d.ts`), so a missing key is a compile error, and tests render with `renderWithProviders`, which throws on a missing key.
- Add a message under the area's namespace (`landing.hero.title`); words shared by several areas go in `common` or `plan`. One ICU message per sentence (`{count, plural, …}`, `t.rich` for links and bold). `test/structural/catalogue-vocabulary.test.ts` guards the one-wording-per-concept rule (DS-28).
- Numbers and dates are rendered only through the shared formatters (DS-29): `Money` / `formatMoney`, `DateText` / `formatDate`, `formatPercent` (`lib/money.ts`), `formatArea` and `formatCount` (`lib/numbers.ts`). No inline `toLocaleString`, `Intl` or `toFixed`.

## Project structure

| Path                                  | Purpose                                                                                                                                               |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app/`                                | App Router pages and layouts; `app/layout.tsx` is the root layout                                                                                     |
| `app/(shell)/`                        | Pages inside the app shell (`layout.tsx`), including `auction/[code]/`                                                                                |
| `app/(shell)/(authenticated)/`        | Signed-in pages (favorites, reminders, office plan, admin, profile); the layout applies `RequireAuthentication`                                       |
| `app/(shell)/search/`                 | The public search (SPEC-005): inside the shell, outside the guard                                                                                     |
| `app/(shell)/support/`                | The public support page (SPEC-009): inside the shell, outside the guard                                                                               |
| `app/(shell)/plans/`                  | The public plans page (SPEC-012): inside the shell, outside the guard; moving it into `(authenticated)` makes it private                              |
| `app/(shell)/termos/`, `privacidade/` | The public legal documents (SPEC-010), read on the server from the API; `app/conta-encerrada/` is the public result screen after an account is closed |
| `app/api/`                            | BFF route handlers, one folder per backend resource                                                                                                   |
| `app/components/`                     | Feature components and their tests                                                                                                                    |
| `app/components/patterns/`            | Shared UI patterns (`AppShell`, `PageHeader`, `EmptyState`, `Money`, and others)                                                                      |
| `app/contexts/`                       | React contexts: auth, favorites, reminders, saved filters                                                                                             |
| `app/theme/`                          | MUI theme, colour tokens, fonts and the colour-scheme control                                                                                         |
| `lib/`                                | Server and shared helpers: `env.ts`, `backend.ts`, `session-cookie.ts`, `api-client.ts`, money and dates                                              |
| `i18n/`                               | next-intl configuration and request setup (pt-BR only)                                                                                                |
| `messages/`                           | `pt-BR.json`, the only message catalogue                                                                                                              |
| `public/brand/`                       | Logo and brand SVGs                                                                                                                                   |
| `test/`                               | Test setup, render helpers and `structural/` checks on the repository                                                                                 |
| `proxy.ts`                            | Per-request CSP nonce for dynamic HTML                                                                                                                |
| `next.config.ts`                      | next-intl plugin, standalone output and security headers                                                                                              |
| `Dockerfile`                          | Production image (build and runtime stages)                                                                                                           |

## Testing

- Vitest with jsdom, Testing Library and vitest-axe. Tests sit next to the code (`*.test.ts(x)`); `test/structural/` checks the repository itself.
- `vitest.config.ts` defines the projects: `unit` (all `*.test.ts(x)` except the date tests) and one `dates:<zone>` project per zone (`dates:America/Los_Angeles`, `dates:America/Sao_Paulo`, `dates:Asia/Tokyo`) for the date regressions. Run one with `npx vitest run --project dates:America/Sao_Paulo`.
- Coverage thresholds are in `vitest.config.ts`. `npm run test:cov` enforces them.
- Rules: [TESTING.md](../docs/guidelines/TESTING.md).

## Conventions

Branches, Conventional Commits, the pull request flow and agent rules are in [DEVELOPMENT.md](../docs/guidelines/DEVELOPMENT.md). Update the affected docs in the same PR (DV-29).
