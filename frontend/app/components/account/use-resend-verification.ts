'use client';

import { useState } from 'react';
import { useAuth } from '@/app/contexts/AuthContext';
import { ApiError, useApiErrorMessage } from '@/lib/api-error';

export type ResendState =
  { name: 'idle' | 'sending' | 'sent' } | { name: 'failed'; message: string };

/**
 * The "Reenviar link" of an account whose e-mail is not confirmed (SPEC-001 BR-001-04): the state
 * of the request and the request itself, shared by the shell banner and the notification
 * preferences page, which draw it their own way. `EMAIL_ALREADY_VERIFIED` is not a failure: the
 * account was confirmed meanwhile (another tab, the link itself), so the account is read again and
 * the warning goes with the flag. Mount it under a `key` of the account, so a different person
 * signing in starts clean.
 */
export function useResendVerification(): { resend: ResendState; sendLink: () => Promise<void> } {
  const apiErrorMessage = useApiErrorMessage();
  const { resendVerificationEmail, refreshUser } = useAuth();
  const [resend, setResend] = useState<ResendState>({ name: 'idle' });

  const sendLink = async () => {
    setResend({ name: 'sending' });
    try {
      await resendVerificationEmail();
      setResend({ name: 'sent' });
    } catch (error: unknown) {
      if (error instanceof ApiError && error.code === 'EMAIL_ALREADY_VERIFIED') {
        await refreshUser();
        return;
      }
      setResend({ name: 'failed', message: apiErrorMessage(error) });
    }
  };

  return { resend, sendLink };
}
