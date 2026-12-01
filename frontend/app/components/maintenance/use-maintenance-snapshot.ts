'use client';

import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import { maintenanceSnapshotSchema, type MaintenanceSnapshot } from '@/lib/maintenance';
import { reportClientError } from '@/lib/report-client-error';

/** SPEC-003 BR-003-03: how often an open page re-checks, never more often. */
export const RECHECK_MS = 60_000;

const hidden = () => document.visibilityState === 'hidden';

/**
 * The windows to announce, kept current while the page is open. `initial` is what the server read
 * for this page: `null` when it could not (the next check is a minute later), `undefined` when
 * nobody read it (the check runs at once). A failed check keeps what is shown. Offline, an abort
 * and a 502 are silent here: the BFF's server side reports what it cannot get from the API. A 200
 * that cannot be read is known only to the browser, so it is reported, once per mounted page
 * (DV-11), with a fixed label and none of the answer (SC-15).
 */
export function useMaintenanceSnapshot(
  initial: MaintenanceSnapshot | null | undefined,
): MaintenanceSnapshot | null {
  const [snapshot, setSnapshot] = useState(initial ?? null);
  const initialRef = useRef(initial);

  useEffect(() => {
    const first = initialRef.current;
    // A snapshot this far from now was served from a cache (or the device clock is off, which
    // then costs one extra request): read it again at once.
    const stale =
      first === undefined ||
      (first !== null && Math.abs(Date.now() - Date.parse(first.checkedAt)) > RECHECK_MS);
    let lastCheck = stale ? Number.NEGATIVE_INFINITY : Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let request: AbortController | undefined;
    let reported = false;

    const reportUnreadable = (label: string) => {
      if (reported) return;
      reported = true;
      reportClientError(new Error(label), { where: 'useMaintenanceSnapshot' });
    };

    const schedule = (delay: number) => {
      clearTimeout(timer);
      timer = setTimeout(due, delay);
    };

    const check = async () => {
      lastCheck = Date.now();
      schedule(RECHECK_MS);
      request?.abort();
      const current = new AbortController();
      request = current;
      try {
        const response = await apiFetch('/api/maintenance/upcoming', {
          cache: 'no-store',
          signal: current.signal,
        });
        if (!response.ok) return;
        const body: unknown = await response.json();
        if (current.signal.aborted) return;
        const parsed = maintenanceSnapshotSchema.safeParse(body);
        if (parsed.success) setSnapshot(parsed.data);
        else reportUnreadable('The BFF answered an unexpected body');
      } catch (error: unknown) {
        // offline or aborted: what is on screen stays. Only a body that is not JSON is a fault.
        if (error instanceof SyntaxError) {
          reportUnreadable('The BFF answered a body that is not JSON');
        }
      }
    };

    // a hidden page asks nothing; it checks when it is seen again
    function due() {
      if (!hidden()) void check();
    }

    const onVisibilityChange = () => {
      if (hidden()) return;
      const wait = RECHECK_MS - (Date.now() - lastCheck);
      if (wait <= 0) void check();
      else schedule(Math.min(wait, RECHECK_MS));
    };

    if (stale) due();
    else schedule(RECHECK_MS);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      clearTimeout(timer);
      request?.abort();
    };
  }, []);

  return snapshot;
}
