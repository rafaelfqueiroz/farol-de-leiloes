'use client';

import { useCallback, useMemo, useSyncExternalStore } from 'react';

/** The closed notices of this tab: window ids only, no personal data (SC-15). */
export const DISMISSED_STORAGE_KEY = 'farol.maintenance.dismissed';

// Holds the value only while the storage refuses to (blocked, full): then the choice lasts until
// the page is reloaded.
let unstored: string | null = null;
const listeners = new Set<() => void>();

function read(): string {
  if (unstored !== null) return unstored;
  try {
    return window.sessionStorage.getItem(DISMISSED_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function write(value: string): void {
  try {
    window.sessionStorage.setItem(DISMISSED_STORAGE_KEY, value);
    unstored = null;
  } catch {
    unstored = value;
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const idsOf = (value: string) => new Set(value.split(',').filter(Boolean));

// The server does not know what this tab closed, so it renders the full notice.
const serverSnapshot = () => '';

export function useDismissedWindows() {
  const value = useSyncExternalStore(subscribe, read, serverSnapshot);
  const dismissed = useMemo(() => idsOf(value), [value]);
  const dismiss = useCallback((ids: string[]) => {
    write([...new Set([...idsOf(read()), ...ids])].join(','));
  }, []);
  const restore = useCallback((ids: string[]) => {
    const kept = idsOf(read());
    ids.forEach((id) => kept.delete(id));
    write([...kept].join(','));
  }, []);
  return { dismissed, dismiss, restore };
}
