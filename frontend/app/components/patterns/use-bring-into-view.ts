'use client';

import { useEffect, useRef, type RefObject } from 'react';

/**
 * DS-19, DS-21: for a message that can appear out of sight, above a scrolled dialog or below the
 * window's edge. Put the ref around it: each time `message` appears or changes it is scrolled into
 * view, by the least movement that shows it and with no smooth scrolling (so it holds for a person
 * who asked for reduced motion). The focus stays where it is, and the announcement stays with the
 * message's own role. A repeated message is a new appearance only if it was taken away in between.
 */
export function useBringIntoView<T extends HTMLElement>(
  message: string | null,
): RefObject<T | null> {
  const ref = useRef<T>(null);
  useEffect(() => {
    // jsdom has no scrollIntoView
    if (message) ref.current?.scrollIntoView?.({ block: 'nearest' });
  }, [message]);
  return ref;
}
