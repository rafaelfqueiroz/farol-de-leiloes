// Server-side only (it reads serverEnv() through backendFetch). SPEC-004 BR-004-24, SPEC-005
// BR-005-17 / AC-16: when the last successful daily update finished, read by the search page and by
// the property page, so both state the same moment. The value is global and not personal, so it
// keeps a short revalidate; a page that is `force-dynamic` reads it fresh at every request anyway.
import { backendFetch } from '@/lib/backend';
import { reportClientError } from '@/lib/report-client-error';

/** Revalidate window of the read, in seconds, where the page lets the data cache apply. */
export const LAST_UPDATE_REVALIDATE_S = 300;

/**
 * The finish of the last successful daily update, an ISO instant, or null before the first one or
 * when the API cannot be reached, refuses, answers something else, or is slower than `timeoutMs`
 * (the line is then left out; the page still works). The route is not throttled (SC-04), so no caller
 * address is forwarded. `where` names the page in the report (SC-15: never the body).
 */
export async function fetchLastUpdatedAt(
  where: string,
  options: { timeoutMs?: number } = {},
): Promise<string | null> {
  try {
    const response = await backendFetch('/auctions/last-update', {
      next: { revalidate: LAST_UPDATE_REVALIDATE_S },
      ...(options.timeoutMs === undefined
        ? {}
        : { signal: AbortSignal.timeout(options.timeoutMs) }),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { finishedAt?: unknown };
    return typeof body.finishedAt === 'string' ? body.finishedAt : null;
  } catch (error: unknown) {
    reportClientError(error, { where });
    return null;
  }
}
