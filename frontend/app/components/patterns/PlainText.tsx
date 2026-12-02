'use client';

import Typography from '@mui/material/Typography';

export interface PlainTextProps {
  /** Text a person typed; shown exactly as written. */
  text: string;
}

/**
 * DS-17 (SPEC-009 frames): free text a person typed, as a block that keeps its line breaks. It is a
 * React text node and nothing else, so markup in it is shown as characters and never interpreted
 * (BR-009-11, SC-17, SC-24): no HTML, no Markdown, no links.
 */
export default function PlainText({ text }: PlainTextProps) {
  return (
    <Typography
      variant="body2"
      sx={{
        m: 0,
        whiteSpace: 'pre-wrap',
        overflowWrap: 'anywhere',
        fontVariantNumeric: 'tabular-nums',
        bgcolor: 'background.muted',
        border: 1,
        borderColor: 'divider',
        borderRadius: 1,
        p: 1.5,
      }}
    >
      {text}
    </Typography>
  );
}
