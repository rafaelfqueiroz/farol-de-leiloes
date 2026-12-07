// Server-side only (it reads serverEnv() through backendFetch). SPEC-004 BR-004-24, SPEC-005
// BR-005-17 / AC-16: when the last successful daily update finished, read by the search page and by
// the property page, so both state the same moment. The value is global and not personal, so the
// read sets a short revalidate: Next 16 keeps it in the data cache for that long on every page, a
// `force-dynamic` one included, so the line can be up to 300 s behind the last update.
import { backendFetch } from '@/lib/backend';
import { reportClientError } from '@/lib/report-client-error';

/** Revalidate window of the read, in seconds, where the page lets the data cache apply. */
export const LAST_UPDATE_REVALIDATE_S = 300;

/**
 * Bound of the read on both pages (BR-005-17): the two pages share one data-cache entry, so
 * neither read may be left unbounded.
 */
export const LAST_UPDATE_TIMEOUT_MS = 2_000;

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
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const read = async (): Promise<string | null> => {
      const response = await backendFetch('/auctions/last-update', {
        next: { revalidate: LAST_UPDATE_REVALIDATE_S },
        ...(options.timeoutMs === undefined
          ? {}
          : { signal: AbortSignal.timeout(options.timeoutMs) }),
      });
      if (!response.ok) return null;
      const body = (await response.json()) as { finishedAt?: unknown };
      return typeof body.finishedAt === 'string' ? body.finishedAt : null;
    };
    if (options.timeoutMs === undefined) return await read();
    // Next waits on its data-cache lock before the AbortSignal applies, so the signal alone does not
    // bound the whole read: the timer does, and the signal still cancels the request itself.
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), options.timeoutMs);
    });
    return await Promise.race([read(), timeout]);
  } catch (error: unknown) {
    // A timeout is silent on both paths, the timer's and the signal's own rejection (BR-005-17).
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      return null;
    }
    reportClientError(error, { where });
    return null;
  } finally {
    clearTimeout(timer);
  }
}
