'use client';

import CheckCircleOutlined from '@mui/icons-material/CheckCircleOutlined';
import CloseOutlined from '@mui/icons-material/CloseOutlined';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import Snackbar from '@mui/material/Snackbar';
import { useState } from 'react';
import { useTranslations } from 'next-intl';

export interface ToastAction {
  /** The verb, from the catalogue ("Desfazer"). */
  label: string;
  onClick: () => void;
}

export interface ToastProps {
  /** The past-tense confirmation, from the catalogue; null shows nothing. */
  message: string | null;
  onClose: () => void;
  /** An optional one-tap action ("Desfazer", SPEC-007 BR-007-03): it runs, then the toast closes. */
  action?: ToastAction;
}

const DURATION_MS = 6000;
// DS-21 (WCAG 2.2.1 timing): a toast with an action stays long enough for keyboard and
// screen-reader users to reach it
const DURATION_WITH_ACTION_MS = 12000;

/**
 * DS-17 (SPEC-009 frames, the Toast primitive): a short confirmation of something that was done,
 * announced politely, gone by itself or with its close button. Failures are never a toast: they stay
 * on screen next to what failed.
 * With an `action` it stays longer, and the Snackbar pauses its timer while the pointer is over it
 * or focus is inside it, so nobody loses the action under their hands.
 */
export default function Toast({ message, onClose, action }: ToastProps) {
  const tCommon = useTranslations('common');
  // The words and the verb it showed last stay on screen until the exit transition ends, so the
  // action and the close button do not flicker away while the toast closes (DS-21).
  const [kept, setKept] = useState<{ message: string | null; label: string | null }>({
    message,
    label: action?.label ?? null,
  });
  const label = action?.label ?? null;
  if (message !== null && (kept.message !== message || kept.label !== label)) {
    setKept({ message, label });
  }
  return (
    <Snackbar
      open={message !== null}
      autoHideDuration={action ? DURATION_WITH_ACTION_MS : DURATION_MS}
      onClose={(_event, reason) => {
        if (reason !== 'clickaway') onClose();
      }}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
    >
      <Alert
        role="status"
        variant="outlined"
        severity="success"
        icon={<CheckCircleOutlined aria-hidden />}
        onClose={kept.label !== null ? undefined : onClose}
        action={
          kept.label !== null ? (
            <>
              <Button
                color="inherit"
                size="small"
                onClick={() => {
                  action?.onClick();
                  onClose();
                }}
              >
                {kept.label}
              </Button>
              <IconButton
                color="inherit"
                size="small"
                aria-label={tCommon('close')}
                onClick={onClose}
              >
                <CloseOutlined aria-hidden fontSize="small" />
              </IconButton>
            </>
          ) : undefined
        }
        sx={(theme) => ({
          alignItems: 'center',
          bgcolor: 'background.raised',
          color: 'text.primary',
          borderColor: 'divider',
          boxShadow: theme.shadows[8],
        })}
      >
        {message ?? kept.message}
      </Alert>
    </Snackbar>
  );
}
