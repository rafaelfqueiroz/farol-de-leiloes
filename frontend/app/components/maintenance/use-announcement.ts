'use client';

import { useCallback, useState } from 'react';
import {
  brasiliaDay,
  kindOf,
  latestEnd,
  type MaintenanceSnapshot,
  type MaintenanceWindowView,
} from '@/lib/maintenance';

/**
 * What there is to tell a screen reader, as it was when it was found: a later check that finds the
 * same cannot reword it, not even when Brasília's day changes.
 */
export interface Announcement {
  /** The windows spoken of: when one of them is gone, the sentence is stale. */
  ids: string[];
  /** The expected end, when a window under way was found or one has started. */
  end: string | null;
  /** The Brasília day of the check that found it. */
  today: string;
  /** The windows found that are still to come. */
  upcoming: MaintenanceWindowView[];
  kind: 'scheduled' | 'expected';
}

/** The windows `snapshot` has that were not known, or have started since; `null` with none. */
function found(known: MaintenanceWindowView[], snapshot: MaintenanceSnapshot): Announcement | null {
  const news = snapshot.windows.filter((window) => {
    const before = known.find((other) => other.id === window.id);
    return !before || (window.inProgress && !before.inProgress);
  });
  if (news.length === 0) return null;
  return {
    ids: news.map((window) => window.id),
    end: news.some((window) => window.inProgress)
      ? latestEnd(snapshot.windows.filter((window) => window.inProgress))
      : null,
    today: brasiliaDay(snapshot.checkedAt),
    upcoming: news.filter((window) => !window.inProgress),
    // the same word as the notice's own title
    kind: kindOf(snapshot.windows.filter((window) => !window.inProgress)),
  };
}

/**
 * SPEC-003 BR-003-03, BR-003-14: only what is found after the page loaded is said. The first
 * snapshot, the server's, is known already; with none (the server could not read it, or did not
 * try) all that the first check finds is new. `silence` empties it.
 */
export function useAnnouncement(snapshot: MaintenanceSnapshot | null) {
  const [state, setState] = useState<{
    snapshot: MaintenanceSnapshot | null;
    said: Announcement | null;
  }>({ snapshot, said: null });

  // adjusted while rendering, so the sentence and the notice change in the same commit
  if (state.snapshot !== snapshot) {
    const windows = snapshot?.windows ?? [];
    const present = new Set(windows.map((window) => window.id));
    const kept = state.said?.ids.every((id) => present.has(id)) ? state.said : null;
    setState({
      snapshot,
      said: (snapshot && found(state.snapshot?.windows ?? [], snapshot)) ?? kept,
    });
  }

  const silence = useCallback(() => setState((last) => ({ ...last, said: null })), []);
  return [state.said, silence] as const;
}
