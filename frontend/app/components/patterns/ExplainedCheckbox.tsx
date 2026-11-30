'use client';

import Box from '@mui/material/Box';
import Checkbox from '@mui/material/Checkbox';
import Typography from '@mui/material/Typography';
import { useId } from 'react';

export interface ExplainedCheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  /** What ticking it does, in one line. */
  label: string;
  /** What happens without it, under the label. */
  note: string;
  explanationTitle: string;
  /** Plain-words facts about what ticking it allows; always visible. */
  explanation: readonly string[];
}

/**
 * DS-17 (SPEC-009 frames): an optional permission that explains itself before it is given. The
 * facts are always on screen and described to the box; when ticked the whole block takes the
 * selected look besides the tick, never colour alone (DS-10). Never ticked for the person: the
 * caller starts it at false.
 */
export default function ExplainedCheckbox({
  checked,
  onChange,
  disabled = false,
  label,
  note,
  explanationTitle,
  explanation,
}: ExplainedCheckboxProps) {
  const id = useId();
  const noteId = `${id}-note`;
  const factsId = `${id}-facts`;

  return (
    <Box
      sx={{
        border: 1,
        borderColor: checked ? 'primary.main' : 'border.control',
        bgcolor: checked ? 'primary.soft' : 'transparent',
        borderRadius: 1,
        p: 1.5,
        display: 'flex',
        flexDirection: 'column',
        gap: 1.5,
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 0.5 }}>
        <Checkbox
          id={id}
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
          slotProps={{ input: { 'aria-describedby': `${noteId} ${factsId}` } }}
          // DS-16: a 44 px target
          sx={(theme) => ({ width: theme.spacing(5.5), height: theme.spacing(5.5), ml: -0.5 })}
        />
        <Box sx={{ pt: 1.25, minWidth: 0 }}>
          <Typography component="label" htmlFor={id} variant="subtitle2" sx={{ display: 'block' }}>
            {label}
          </Typography>
          <Typography
            id={noteId}
            variant="caption"
            sx={{ display: 'block', color: 'text.secondary' }}
          >
            {note}
          </Typography>
        </Box>
      </Box>
      <Box
        id={factsId}
        sx={{ bgcolor: checked ? 'background.paper' : 'background.muted', borderRadius: 1, p: 1.5 }}
      >
        <Typography variant="subtitle2" component="p">
          {explanationTitle}
        </Typography>
        <Box component="ul" sx={{ m: 0, mt: 0.75, pl: 2.5 }}>
          {explanation.map((fact) => (
            <Typography key={fact} component="li" variant="body2">
              {fact}
            </Typography>
          ))}
        </Box>
      </Box>
    </Box>
  );
}
