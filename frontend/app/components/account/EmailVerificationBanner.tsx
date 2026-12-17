'use client';

import Box from '@mui/material/Box';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import ShellBanner from '@/app/components/patterns/ShellBanner';
import { useAuth } from '@/app/contexts/AuthContext';
import { useResendVerification } from '@/app/contexts/ResendVerificationContext';
import { reportClientError } from '@/lib/report-client-error';
import ResendLinkButton from './ResendLinkButton';

function UnconfirmedNotice({ email }: { email: string }) {
  const t = useTranslations('account.emailBanner');
  const { checkVerificationStatus } = useAuth();
  const { resend, round, announces, sendLink } = useResendVerification();

  // BR-001-04: the person confirms from the e-mail in another tab and comes back to this one:
  // ask again when it is shown or focused, so the warning goes without a reload. The latest
  // function is kept in a ref, so the listeners are set up once. This notice only exists while the
  // account is unconfirmed, so a confirmed account no longer listens.
  const check = useRef(checkVerificationStatus);
  useEffect(() => {
    check.current = checkVerificationStatus;
  });
  useEffect(() => {
    const recheck = () => {
      if (document.visibilityState === 'hidden') return;
      check
        .current()
        .catch((error: unknown) =>
          reportClientError(error, { where: 'EmailVerificationBanner.recheck' }),
        );
    };
    window.addEventListener('focus', recheck);
    document.addEventListener('visibilitychange', recheck);
    return () => {
      window.removeEventListener('focus', recheck);
      document.removeEventListener('visibilitychange', recheck);
    };
  }, []);

  // frame 5.3: once sent the notice turns informative and the action waits; frame 5, error: the
  // error text takes the place of the warning in the same banner
  let severity: 'warning' | 'info' | 'error' = 'warning';
  let message = t('unconfirmed');
  if (resend.name === 'sent') {
    severity = 'info';
    message = t('sent', { email });
  } else if (resend.name === 'limited' || resend.name === 'failed') {
    severity = 'error';
    message = resend.message;
  }

  return (
    // the message alone is the live region: the button's countdown must not be read every second
    <ShellBanner
      severity={severity}
      role="note"
      action={
        <ResendLinkButton
          color="inherit"
          label={t('resend')}
          busyLabel={t('resending')}
          onClick={() => void sendLink()}
        />
      }
    >
      <Box component="span" role={announces ? 'status' : undefined}>
        {/* a new node for each result, so the same words are read again */}
        <span key={round}>{message}</span>
      </Box>
    </ShellBanner>
  );
}

/**
 * BR-001-04 (frame 5): the one global warning for an account whose e-mail is not confirmed. It
 * fills the `AppShell` banner slot, so it shows on every signed-in page and disappears as soon as
 * the account becomes confirmed. Google accounts arrive confirmed and guests have no account, so
 * neither sees it.
 */
export default function EmailVerificationBanner() {
  const { user } = useAuth();
  if (!user || user.emailVerified !== false) return null;
  return <UnconfirmedNotice email={user.email} />;
}
