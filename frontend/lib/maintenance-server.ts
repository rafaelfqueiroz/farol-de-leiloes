// Server-side only (it reads serverEnv() through backendFetch). The maintenance banner's data
// (SPEC-003 BR-003-03), read by the shell layout, so it is on the page at first paint, and by the
// BFF route the open page re-checks. The backend endpoint is public: no cookie is read or sent.
// The route passes the caller's validated X-Forwarded-For (AR-02, SC-04); the layout passes nothing.
//
// The banner must never hold the app back: the call is bounded and never throws.
import { backendFetch } from '@/lib/backend';
import {
  toMaintenanceSnapshot,
  upcomingMaintenanceSchema,
  type MaintenanceSnapshot,
} from '@/lib/maintenance';
import { reportClientError } from '@/lib/report-client-error';

/** The longest a page waits for the notice. The backend answers from a 30 s cache. */
export const MAINTENANCE_TIMEOUT_MS = 1_000;

const WHERE = 'maintenance banner';

/** Every page reads this, so a slow or absent backend is reported once in this long, per process. */
const REPORT_INTERVAL_MS = 60_000;
let lastReportAt = Number.NEGATIVE_INFINITY;

function report(error: unknown): void {
  const now = Date.now();
  if (now - lastReportAt < REPORT_INTERVAL_MS) return;
  lastReportAt = now;
  reportClientError(error, { where: WHERE });
}

/** The windows to announce now, or null when they cannot be read (the banner then shows nothing). */
export async function fetchMaintenanceSnapshot(
  headers: Record<string, string> = {},
): Promise<MaintenanceSnapshot | null> {
  try {
    const response = await backendFetch('/maintenance/upcoming', {
      headers: { ...headers, Accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(MAINTENANCE_TIMEOUT_MS),
    });
    if (!response.ok) {
      report(new Error(`Backend answered ${response.status}`));
      return null;
    }
    const parsed = upcomingMaintenanceSchema.safeParse(await response.json());
    if (!parsed.success) {
      // SC-15: a fixed sentence, never the payload (the announcement text is in it).
      report(new Error('Backend answered an unexpected body'));
      return null;
    }
    return toMaintenanceSnapshot(parsed.data, new Date());
  } catch (error: unknown) {
    // A body that is not JSON puts part of itself in the SyntaxError's message (SC-15).
    report(
      error instanceof SyntaxError ? new Error('Backend answered a body that is not JSON') : error,
    );
    return null;
  }
}
