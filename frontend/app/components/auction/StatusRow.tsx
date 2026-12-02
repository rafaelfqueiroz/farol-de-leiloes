import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import type { ReactNode } from 'react';
import StatusBadge, { type Status } from '../patterns/StatusBadge';

export interface StatusRowProps {
  /** What the row is about: "FGTS". */
  label: string;
  status: Status;
  /** The state in words: "Aceita". The badge never relies on its colour (DS-10). */
  statusLabel: string;
  /** A decorative icon before the label. */
  icon?: ReactNode;
}

/**
 * DS-17 (SPEC-005 frame): a label with a `StatusBadge` at the end of the line, one per line with a
 * hairline between them, at least 44 px tall. The page puts the rows in a `<ul>`/`<li>` of its own
 * when it needs a list.
 */
export default function StatusRow({ label, status, statusLabel, icon }: StatusRowProps) {
  return (
    <Box
      sx={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 0.5,
        columnGap: 1.5,
        // 44 px (DS-13): a plain value, because a function in `sx` cannot cross to MUI's client Box
        minHeight: 44,
        py: 0.75,
        borderBottom: 1,
        borderColor: 'divider',
        '&:last-child': { borderBottom: 0 },
      }}
    >
      <Typography
        variant="body2"
        component="span"
        sx={{ display: 'flex', alignItems: 'center', gap: 1.25, fontWeight: 600, minWidth: 0 }}
      >
        {icon ? (
          <Box component="span" aria-hidden sx={{ display: 'flex', color: 'text.secondary' }}>
            {icon}
          </Box>
        ) : null}
        {label}
      </Typography>
      <StatusBadge status={status} label={statusLabel} />
    </Box>
  );
}
