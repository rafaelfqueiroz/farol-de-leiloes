'use client';

import CheckCircleOutlined from '@mui/icons-material/CheckCircleOutlined';
import Alert from '@mui/material/Alert';
import Snackbar from '@mui/material/Snackbar';

export interface ToastProps {
  /** The past-tense confirmation, from the catalogue; null shows nothing. */
  message: string | null;
  onClose: () => void;
}

const DURATION_MS = 6000;

/**
 * DS-17 (SPEC-009 frames, the Toast primitive): a short confirmation of something that was done,
 * announced politely, gone by itself or with its close button. Failures are never a toast: they stay
 * on screen next to what failed.
 */
export default function Toast({ message, onClose }: ToastProps) {
  return (
    <Snackbar
      open={message !== null}
      autoHideDuration={DURATION_MS}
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
        onClose={onClose}
        sx={(theme) => ({
          alignItems: 'center',
          bgcolor: 'background.raised',
          color: 'text.primary',
          borderColor: 'divider',
          boxShadow: theme.shadows[8],
        })}
      >
        {message}
      </Alert>
    </Snackbar>
  );
}
