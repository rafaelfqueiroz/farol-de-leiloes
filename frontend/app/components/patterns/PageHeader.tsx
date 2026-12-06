'use client';

import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import type { ReactNode, Ref } from 'react';

export interface PageHeaderProps {
  /** Rendered as the page's only <h1> (DS-15). */
  title: string;
  summary?: ReactNode;
  /** Beside the title, outside the <h1>: the record's state badge (SPEC-009 frames). */
  titleAdornment?: ReactNode;
  /** Slot for the Breadcrumbs primitive, shown on pages two or more levels deep. */
  breadcrumbs?: ReactNode;
  /** Right of the title from md; below it on phone. */
  actions?: ReactNode;
  /**
   * The `h1` itself, for a page that moves focus to its title when what had focus is gone (DS-21):
   * given, the title is focusable by script (`tabIndex` -1), never by Tab.
   */
  titleRef?: Ref<HTMLHeadingElement>;
}

export default function PageHeader({
  title,
  summary,
  titleAdornment,
  breadcrumbs,
  actions,
  titleRef,
}: PageHeaderProps) {
  return (
    <Stack spacing={1}>
      {breadcrumbs}
      <Stack
        direction={{ xs: 'column', md: 'row' }}
        spacing={2}
        sx={{ justifyContent: 'space-between', alignItems: { xs: 'stretch', md: 'flex-start' } }}
      >
        <Box sx={{ minWidth: 0 }}>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 2 }}>
            <Typography
              variant="h1"
              component="h1"
              ref={titleRef}
              tabIndex={titleRef ? -1 : undefined}
              sx={{ textWrap: 'balance', overflowWrap: 'anywhere', minWidth: 0 }}
            >
              {title}
            </Typography>
            {titleAdornment}
          </Box>
          {summary ? (
            <Typography variant="body1" sx={{ color: 'text.secondary', mt: 0.5 }}>
              {summary}
            </Typography>
          ) : null}
        </Box>
        {actions ? (
          <Stack
            direction="row"
            spacing={1}
            useFlexGap
            sx={{ flexWrap: 'wrap', flexShrink: 0, alignItems: 'center' }}
          >
            {actions}
          </Stack>
        ) : null}
      </Stack>
    </Stack>
  );
}
