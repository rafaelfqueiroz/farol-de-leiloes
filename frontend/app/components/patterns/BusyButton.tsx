'use client';

import Box from '@mui/material/Box';
import Button, { type ButtonProps } from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import type { ReactNode } from 'react';

export interface BusyButtonProps extends Omit<ButtonProps, 'disabled'> {
  /** The action is running: spinner, `busyLabel`, no second click. */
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
  /**
   * The labels the button can show besides `busyLabel`: room is kept for the widest of them all, so
   * it has one width in every state. Without it the button is as wide as its label. Not with
   * `startIcon`.
   */
  reserve?: readonly string[];
}

/** One label of a button that keeps room for several: they share a cell, and one is seen. */
function Layer({ hidden = false, children }: { hidden?: boolean; children: ReactNode }) {
  return (
    <Box
      component="span"
      // hidden from everyone: not seen, not in the accessible name
      aria-hidden={hidden || undefined}
      sx={{
        gridArea: '1 / 1',
        display: 'inline-flex',
        alignItems: 'center',
        gap: 1,
        visibility: hidden ? 'hidden' : undefined,
        // room is measured with the figures a countdown is shown with; on the whole button they
        // would also space out the hyphen of "e-mail"
        fontVariantNumeric: hidden ? 'tabular-nums' : undefined,
      }}
    >
      {children}
    </Box>
  );
}

/**
 * DS-17 (SPEC-012 frame 17): the button of an action that takes a moment. While `busy` it is
 * `aria-busy` and `aria-disabled` rather than `disabled`, so focus stays on it and a screen reader
 * hears the new label; clicks are ignored; the spinner is decorative and the label carries the
 * state (DS-10, DS-21). With `reserve` it never changes width, so nothing beside it moves.
 */
export default function BusyButton({
  busy = false,
  waiting = false,
  busyLabel,
  reserve,
  children,
  startIcon,
  onClick,
  sx,
  ...rest
}: BusyButtonProps) {
  const spinner = <CircularProgress size="1em" color="inherit" aria-hidden />;
  const label = busy ? busyLabel : children;

  return (
    <Button
      {...rest}
      aria-busy={busy || undefined}
      aria-disabled={busy || waiting || undefined}
      // `aria-disabled` alone would still submit a form
      onClick={busy || waiting ? (event) => event.preventDefault() : onClick}
      // a button that keeps room for its labels holds the spinner with the label, in the cell
      startIcon={busy ? (reserve ? undefined : spinner) : startIcon}
      {...(waiting ? { disableRipple: true } : {})}
      sx={[
        { cursor: busy ? 'progress' : undefined },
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
      {reserve ? (
        <Box
          component="span"
          sx={{ display: 'inline-grid', justifyItems: 'center', alignItems: 'center' }}
        >
          <Layer>
            {busy ? spinner : null}
            {label}
          </Layer>
          {reserve.map((each) => (
            <Layer key={each} hidden>
              {each}
            </Layer>
          ))}
          <Layer hidden>
            <Box component="span" sx={{ width: '1em' }} />
            {busyLabel}
          </Layer>
        </Box>
      ) : (
        label
      )}
    </Button>
  );
}
