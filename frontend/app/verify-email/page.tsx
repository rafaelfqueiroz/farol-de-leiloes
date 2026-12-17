'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Typography, Button, Alert } from '@mui/material';
import MailOutlineIcon from '@mui/icons-material/MailOutline';
import ResendLinkButton from '@/app/components/account/ResendLinkButton';
import { LoadingScreen, ResultScreen } from '@/app/components/patterns/PublicScreens';
import { useAuth } from '../contexts/AuthContext';
import { useResendVerification } from '../contexts/ResendVerificationContext';
import { safeNextPath } from '@/lib/safe-redirect';

export default function VerifyEmailPage() {
  const router = useRouter();
  const { user, loading, isAuthenticated, emailVerified, logout } = useAuth();
  const t = useTranslations('verifyEmail.pending');
  const tCommon = useTranslations('common');
  const { resend, round, announces, sendLink } = useResendVerification('show');

  useEffect(() => {
    if (!loading) {
      if (!isAuthenticated) {
        router.push('/login');
      } else if (emailVerified) {
        // SPEC-005 BR-005-03: back to the page the account prompt came from, when there is one
        router.push(safeNextPath(new URLSearchParams(window.location.search).get('next')) ?? '/');
      }
    }
  }, [loading, isAuthenticated, emailVerified, router]);

  const handleLogout = async () => {
    await logout();
    router.push('/login');
  };

  if (loading) {
    return <LoadingScreen title={tCommon('loading')} />;
  }

  if (!isAuthenticated || emailVerified) {
    return null;
  }

  return (
    <ResultScreen
      tone="info"
      icon={MailOutlineIcon}
      title={t('title')}
      description={t.rich('description', {
        email: user?.email ?? '',
        strong: (chunks) => <strong>{chunks}</strong>,
      })}
    >
      {resend.name === 'sent' && (
        <Alert severity="success" role={announces ? 'alert' : 'note'}>
          <span key={round}>{t('sent')}</span>
        </Alert>
      )}

      {(resend.name === 'limited' || resend.name === 'failed') && (
        <Alert severity="error" role={announces ? 'alert' : 'note'}>
          <span key={round}>{resend.message}</span>
        </Alert>
      )}

      <ResendLinkButton
        fullWidth
        size="large"
        variant="contained"
        label={t('resend')}
        busyLabel={t('sending')}
        onClick={() => void sendLink()}
      />

      <Button fullWidth size="large" variant="outlined" onClick={handleLogout}>
        {tCommon('signOut')}
      </Button>

      <Typography variant="caption" sx={{ color: 'text.secondary' }}>
        {t('expiry')}
      </Typography>
    </ResultScreen>
  );
}
