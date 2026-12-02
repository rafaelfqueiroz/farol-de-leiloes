'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Alert, Button } from '@mui/material';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import Link from 'next/link';
import { ResultScreen } from '@/app/components/patterns/PublicScreens';
import { useAuth } from '@/app/contexts/AuthContext';
import { readApiError, useApiErrorMessage } from '@/lib/api-error';
import { takeEmailLinkReturn } from '@/lib/email-link-return';

export default function VerifyEmailTokenPage() {
  const { refreshUser } = useAuth();
  const t = useTranslations('verifyEmail.token');
  const apiErrorMessage = useApiErrorMessage();
  const params = useParams();
  const token = params.token as string;
  const [status, setStatus] = useState<'loading' | 'success' | 'error'>('loading');
  const [error, setError] = useState('');
  // BR-005-03: the page the person left to sign up, kept in this browser until the link is used
  const [keptPage, setKeptPage] = useState<string | null>(null);

  useEffect(() => {
    const verifyEmail = async () => {
      try {
        const response = await fetch('/api/auth/verify-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token }),
        });

        if (!response.ok) {
          throw await readApiError(response);
        }

        // a signed-in visitor of this browser is confirmed now: the shell's banner must go
        await refreshUser();
        // read once the address is confirmed; a refused link keeps the page for the next try. A
        // repeated run (development) must not erase what the first one took
        const kept = takeEmailLinkReturn();
        setKeptPage((current) => current ?? kept);
        setStatus('success');
      } catch (err: unknown) {
        setStatus('error');
        setError(apiErrorMessage(err));
      }
    };

    if (token) {
      void verifyEmail();
    }
  }, [token, apiErrorMessage, refreshUser]);

  if (status === 'loading') {
    return <ResultScreen loading title={t('loadingTitle')} description={t('loadingHint')} />;
  }

  if (status === 'success') {
    return (
      <ResultScreen
        tone="success"
        icon={CheckCircleOutlineIcon}
        title={t('successTitle')}
        description={t('successHint')}
      >
        {/* BR-001-04: no redirect to a bare /login. The page may be public, and an account action
            there asks for the sign-in itself */}
        <Button
          component={Link}
          href={keptPage ?? '/search'}
          variant="contained"
          size="large"
          fullWidth
        >
          {keptPage ? t('backToPage') : t('goToSearch')}
        </Button>
      </ResultScreen>
    );
  }

  return (
    <ResultScreen
      tone="error"
      icon={ErrorOutlineIcon}
      title={t('errorTitle')}
      description={t('errorHint')}
    >
      <Alert severity="error" sx={{ textAlign: 'left' }}>
        {error}
      </Alert>
      <Button component={Link} href="/login" variant="contained" size="large" fullWidth>
        {t('goToLogin')}
      </Button>
    </ResultScreen>
  );
}
