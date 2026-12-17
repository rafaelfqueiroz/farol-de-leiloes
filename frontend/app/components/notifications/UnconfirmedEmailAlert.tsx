'use client';

import Box from '@mui/material/Box';
import { useTranslations } from 'next-intl';
import ResendLinkButton from '@/app/components/account/ResendLinkButton';
import InlineAlert from '@/app/components/patterns/InlineAlert';
import { useResendVerification, useResendWait } from '@/app/contexts/ResendVerificationContext';

/**
 * SPEC-008 BR-008-08 (frame state 4): an account whose e-mail is not confirmed receives only the
 * account notices, so the page says so, above the cards, and offers a new link. The switches stay
 * usable: the choices are kept for when the e-mail is confirmed. The resend is the shell banner's
 * (`useResendVerification`, same texts under `account.emailBanner`); this notice does not re-check
 * the status itself, the banner does.
 */
export default function UnconfirmedEmailAlert({ email }: { email: string }) {
  const t = useTranslations('notifications.preferences');
  const tBanner = useTranslations('account.emailBanner');
  const { resend, round, announces, sendLink } = useResendVerification();
  const { busy } = useResendWait();

  // as the shell banner: once sent the notice turns informative and the action waits
  let severity: 'warning' | 'info' | 'error' = 'warning';
  let message = t('unconfirmed');
  if (resend.name === 'sent') {
    severity = 'info';
    message = tBanner('sent', { email });
  } else if (resend.name === 'limited' || resend.name === 'failed') {
    severity = 'error';
    message = resend.message;
  }
  // while asking again the old text is not an alert any more, so what comes next is read as new
  const live = severity === 'error' && !busy ? 'alert' : 'status';

  return (
    <InlineAlert
      severity={severity}
      action={
        <ResendLinkButton
          variant="outlined"
          label={tBanner('resend')}
          busyLabel={tBanner('resending')}
          onClick={() => void sendLink()}
        />
      }
    >
      {/* the message alone is the live region; a new element for an error, so it is read */}
      <Box component="span" key={live} role={announces ? live : undefined}>
        <span key={round}>{message}</span>
      </Box>
    </InlineAlert>
  );
}
