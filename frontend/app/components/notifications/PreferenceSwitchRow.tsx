'use client';

import Box from '@mui/material/Box';
import MuiLink from '@mui/material/Link';
import Stack from '@mui/material/Stack';
import Switch from '@mui/material/Switch';
import Typography from '@mui/material/Typography';
import Link from 'next/link';
import { useId, type ReactNode, type Ref } from 'react';
import InlineAlert from '@/app/components/patterns/InlineAlert';
import { useBringIntoView } from '@/app/components/patterns/use-bring-into-view';

interface PreferenceSwitchRowProps {
  label: string;
  description: string;
  /** Where the choice behind the notice is made, when it is somewhere else ("Ir para Filtros salvos"). */
  link?: { href: string; label: string };
  checked: boolean;
  /** Held while this one change is being saved (SPEC-008 BR-008-02); the other switches stay usable. */
  saving: boolean;
  /** The inline error of a save that failed, under the row (frame state 3). */
  failure?: string | null;
  /** What follows from the switch as it stands (frame F5e), under the row. */
  note?: ReactNode;
  onChange: (enabled: boolean) => void;
  inputRef?: Ref<HTMLInputElement>;
}

// SPEC-008 BR-008-02 (frame "Preferências de notificação"): one optional notice, its switch on the
// right. The switch is named by the visible `<label>` (a click on the words toggles it too) and
// described by the line under it; `role="switch"` says what MUI's checkbox input is to a screen
// reader (as WhatsappSection).
export default function PreferenceSwitchRow({
  label,
  description,
  link,
  checked,
  saving,
  failure,
  note,
  onChange,
  inputRef,
}: PreferenceSwitchRowProps): ReactNode {
  const inputId = useId();
  const descriptionId = useId();
  const failureId = useId();
  const noteId = useId();
  // the note and the failure are part of the description only while they show (code review P3-5)
  const describedBy = [descriptionId, note ? noteId : null, failure ? failureId : null]
    .filter(Boolean)
    .join(' ');
  const failureRef = useBringIntoView<HTMLDivElement>(failure ?? null);
  return (
    <Box component="li" sx={{ borderTop: 1, borderColor: 'divider', py: 1 }}>
      <Stack direction="row" spacing={2} sx={{ alignItems: 'center', minHeight: 44 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography
            component="label"
            htmlFor={inputId}
            variant="subtitle2"
            sx={{ display: 'block' }}
          >
            {label}
          </Typography>
          <Typography
            id={descriptionId}
            variant="body2"
            sx={{ color: 'text.secondary', overflowWrap: 'anywhere' }}
          >
            {description}
          </Typography>
          {link ? (
            <MuiLink
              component={Link}
              href={link.href}
              underline="always"
              variant="body2"
              sx={{ display: 'inline-flex', alignItems: 'center', minHeight: 44 }}
            >
              {link.label}
            </MuiLink>
          ) : null}
        </Box>
        <Switch
          id={inputId}
          checked={checked}
          disabled={saving}
          onChange={(event) => onChange(event.target.checked)}
          inputRef={inputRef}
          slotProps={{
            input: {
              role: 'switch',
              'aria-describedby': describedBy,
              'aria-busy': saving || undefined,
            },
          }}
        />
      </Stack>
      {note ? (
        <Box sx={{ pt: 1 }}>
          <InlineAlert severity="warning" role="note">
            {/* the id is on the words alone, so the alert's icon stays out of the description */}
            <span id={noteId}>{note}</span>
          </InlineAlert>
        </Box>
      ) : null}
      {failure ? (
        <Box
          id={failureId}
          ref={failureRef}
          sx={{ mt: 1, scrollMargin: (theme) => theme.spacing(2) }}
        >
          <InlineAlert severity="error" role="alert">
            {failure}
          </InlineAlert>
        </Box>
      ) : null}
    </Box>
  );
}
