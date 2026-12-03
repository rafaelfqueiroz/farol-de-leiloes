// AR-47: browser error reporting (Next.js loads this before hydration). No tracing, no replay,
// scrubbed events and breadcrumbs (SC-15); inert without NEXT_PUBLIC_SENTRY_DSN.
//
// SPEC-003 #145: only the listeners are set up here. The Sentry SDK itself is fetched and started
// on the first error (lib/report-client-error.ts), so it is not part of any page's first load.
import { reportUncaughtErrors } from '@/lib/report-client-error';

reportUncaughtErrors(window);
