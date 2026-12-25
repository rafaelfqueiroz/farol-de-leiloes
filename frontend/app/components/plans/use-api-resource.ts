'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiJson } from '@/lib/api-client';

export type Resource<T> =
  /** Nothing to read yet (the path is not known, or auth is still loading). */
  | { name: 'idle' }
  | { name: 'loading' }
  | { name: 'ready'; data: T }
  | { name: 'error'; error: unknown };

/**
 * Reads one BFF path (`apiJson`): `idle` while `path` is null, `loading`, then `ready` or `error`
 * (the `ApiError` is kept for `useApiErrorMessage`). `reload` reads again; a slower, older answer
 * never replaces a newer one. `quiet` reloads without going back to `loading`, so a page that is
 * waiting for the provider (an upgrade, a confirmation) does not flash its skeleton on every read.
 * With `accept`, a read that fails, or whose answer it refuses, leaves what is already on screen
 * (the caller still gets an error), for a read made behind something that must not be torn down,
 * such as an open dialog. `timeoutMs` gives up on a read that has not answered by then.
 */
export interface ReadOptions<T> {
  quiet?: boolean;
  accept?: (data: T) => boolean;
  timeoutMs?: number;
}

export function useApiResource<T>(path: string | null): {
  state: Resource<T>;
  /** Reads again; resolves with what was read, or null when a newer read superseded it. */
  reload: (options?: ReadOptions<T>) => Promise<Resource<T> | null>;
} {
  const [state, setState] = useState<Resource<T>>(
    path === null ? { name: 'idle' } : { name: 'loading' },
  );
  const reads = useRef(0);

  const load = useCallback(
    async ({ quiet, accept, timeoutMs }: ReadOptions<T>): Promise<Resource<T> | null> => {
      const read = ++reads.current;
      if (path === null) {
        setState({ name: 'idle' });
        return { name: 'idle' };
      }
      // with `accept` a failed read keeps the screen, so it must not be cleared first
      if (!quiet && !accept) setState({ name: 'loading' });
      const giveUp = timeoutMs === undefined ? null : new AbortController();
      const timer = giveUp ? setTimeout(() => giveUp.abort(), timeoutMs) : undefined;
      try {
        const data = await (giveUp
          ? apiJson<T>(path, { signal: giveUp.signal })
          : apiJson<T>(path));
        if (reads.current !== read) return null;
        if (accept && !accept(data))
          return { name: 'error', error: new Error('unexpected answer') };
        setState({ name: 'ready', data });
        return { name: 'ready', data };
      } catch (error: unknown) {
        if (reads.current !== read) return null;
        if (!accept) setState({ name: 'error', error });
        return { name: 'error', error };
      } finally {
        clearTimeout(timer);
      }
    },
    [path],
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reading a BFF path starts in an effect
    void load({});
    return () => {
      // an answer to a path that is no longer wanted is dropped
      reads.current += 1;
    };
  }, [load]);

  const reload = useCallback((options: ReadOptions<T> = {}) => load(options), [load]);
  return { state, reload };
}
