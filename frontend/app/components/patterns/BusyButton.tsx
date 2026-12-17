'use client';

import Button, { type ButtonProps } from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import { useLayoutEffect, useRef, useState } from 'react';

export interface BusyButtonProps extends Omit<ButtonProps, 'disabled'> {
  /** The action is running: spinner, `busyLabel`, no second click, same footprint. */
  busy?: boolean;
  /** What the button says while it runs, from the catalogue: "Abrindo pagamento…". */
  busyLabel: string;
  /** Not available at all (not the same as busy). */
  disabled?: boolean;
  /**
   * Not usable for a while, and the label says how long: like `busy` it keeps focus and ignores
   * clicks, with no spinner; it is drawn as off and its digits stand in columns.
   */
  waiting?: boolean;
}

/**
 * DS-17 (SPEC-012 frame 17): the button of an action that takes a moment. While `busy` it is
 * `aria-busy` and `aria-disabled` rather than `disabled`, so focus stays on it and a screen reader
 * hears the new label; clicks are ignored; the spinner is decorative and the label carries the
 * state (DS-10, DS-21). It never gets narrower than it was (the width is measured as it goes
 * busy or waiting), so the layout does not jump.
 */
export default function BusyButton({
  busy = false,
  waiting = false,
  busyLabel,
  children,
  startIcon,
  onClick,
  sx,
  ...rest
}: BusyButtonProps) {
  const ref = useRef<HTMLButtonElement>(null);
  const [width, setWidth] = useState<number | null>(null);

  // measured before paint; a button that goes from busy to waiting keeps what it had
  useLayoutEffect(() => {
    setWidth(busy || waiting ? (ref.current?.offsetWidth ?? null) : null);
  }, [busy, waiting]);

  return (
    <Button
      {...rest}
      ref={ref}
      aria-busy={busy || undefined}
      aria-disabled={busy || waiting || undefined}
      // `aria-disabled` alone would still submit a form
      onClick={busy || waiting ? (event) => event.preventDefault() : onClick}
      startIcon={busy ? <CircularProgress size="1em" color="inherit" aria-hidden /> : startIcon}
      {...(waiting ? { disableRipple: true } : {})}
      sx={[
        { minWidth: width ?? undefined, cursor: busy ? 'progress' : undefined },
        // the label carries information, so it keeps a readable ink, not `text.disabled` (DS-08)
        waiting && {
          cursor: 'default',
          fontVariantNumeric: 'tabular-nums',
          color: 'text.secondary',
          bgcolor: 'background.muted',
          borderColor: 'divider',
          '&:hover': { bgcolor: 'background.muted', borderColor: 'divider' },
        },
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    >
      {busy ? busyLabel : children}
    </Button>
  );
}
