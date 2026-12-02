'use client';

import Box from '@mui/material/Box';
import { useTranslations } from 'next-intl';

export type Status = 'onTime' | 'late' | 'done' | 'cancelled' | 'neutral';

/** SPEC-009 frames: the two feedback tones a state may take besides the status tokens. */
export type FeedbackTone = 'info' | 'warning';

export type StatusBadgeProps =
  | {
      status: Status;
      /** The text of a state the shared labels do not name ("Não confirmado"); it comes from the catalogue. */
      label?: string;
    }
  /** A feedback tone has no label of its own: the caller names the state. */
  | { status: FeedbackTone; label: string };

// DS-10: the label always shows; the colour and the dot are never the only signal.
export default function StatusBadge({ status, label }: StatusBadgeProps) {
  const t = useTranslations('patterns.statusBadge');
  const hollow = status === 'cancelled';
  const feedback = status === 'info' || status === 'warning';

  return (
    <Box
      component="span"
      data-status={status}
      sx={(theme) => ({
        display: 'inline-flex',
        alignItems: 'center',
        gap: 0.75,
        px: 1.25,
        py: 0.25,
        borderRadius: `${theme.shape.pillRadius}px`,
        bgcolor: feedback ? `${status}.soft` : `status.${status}Surface`,
        color: feedback ? `${status}.main` : `status.${status}`,
        ...theme.typography.caption,
        // the 600 weight the theme already uses for labels (typography.button)
        fontWeight: theme.typography.button.fontWeight,
        whiteSpace: 'nowrap',
      })}
    >
      <Box
        component="span"
        aria-hidden
        sx={(theme) => ({
          width: theme.spacing(0.75),
          height: theme.spacing(0.75),
          borderRadius: '50%',
          flexShrink: 0,
          boxSizing: 'border-box',
          // cancelled: hollow dot, a second cue besides the label
          ...(hollow
            ? {
                borderWidth: theme.spacing(0.25),
                borderStyle: 'solid',
                borderColor: 'currentColor',
              }
            : { bgcolor: 'currentColor' }),
        })}
      />
      {label ?? (status === 'info' || status === 'warning' ? null : t(status))}
    </Box>
  );
}
