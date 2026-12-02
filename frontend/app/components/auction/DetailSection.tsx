import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import Typography from '@mui/material/Typography';
import type { ReactNode } from 'react';

export interface DetailSectionProps {
  /** The section's name: the page's `h2` (DS-15, the frame's "Leilões", "Ocupação"). */
  title: string;
  /** A quieter line under the title ("Horário de Brasília."). */
  note?: string;
  children: ReactNode;
}

/**
 * DS-17, DS-30 (SPEC-005 frame): one section of the property page, a `Card` with an `h2`. The page
 * has one `h1` (the header) and every section below it is an `h2`. No state, no `'use client'`.
 */
export default function DetailSection({ title, note, children }: DetailSectionProps) {
  return (
    <Card component="section" sx={{ p: { xs: 2, md: 3 }, minWidth: 0 }}>
      <Typography variant="h2" component="h2" sx={{ m: 0 }}>
        {title}
      </Typography>
      {note ? (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
          {note}
        </Typography>
      ) : null}
      <Box sx={{ mt: 2 }}>{children}</Box>
    </Card>
  );
}
