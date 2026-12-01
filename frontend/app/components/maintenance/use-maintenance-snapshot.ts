'use client';

import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '@/lib/api-client';
import { maintenanceSnapshotSchema, type MaintenanceSnapshot } from '@/lib/maintenance';

/** SPEC-003 BR-003-03: how often an open page re-checks, never more often. */
export const RECHECK_MS = 60_000;

const hidden = () => document.visibilityState === 'hidden';

/**
 * The windows to announce, kept current while the page is open. `initial` is what the server read
 * for this page: `null` when it could not (the next check is a minute later), `undefined` when
 * nobody read it (the check runs at once). A failed check keeps what is shown and reports nothing
 * here: the server side of the BFF already did (DV-11).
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
        const parsed = maintenanceSnapshotSchema.safeParse(await response.json());
        if (parsed.success && !current.signal.aborted) setSnapshot(parsed.data);
      } catch {
        // offline, aborted or not an answer: what is on screen stays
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
