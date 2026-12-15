'use client';

import Button from '@mui/material/Button';
import { useTranslations } from 'next-intl';
import InlineAlert from '@/app/components/patterns/InlineAlert';
import { useResendVerification } from '@/app/components/account/use-resend-verification';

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
  const { resend, sendLink } = useResendVerification();

  // as the shell banner: once sent, the notice turns informative and the action goes, so links are
  // not requested in a row
  if (resend.name === 'sent') {
    return (
      <InlineAlert severity="info" role="status">
        {tBanner('sent', { email })}
      </InlineAlert>
    );
  }
  const action = (
    <Button variant="outlined" onClick={() => void sendLink()} disabled={resend.name === 'sending'}>
      {resend.name === 'sending' ? tBanner('resending') : tBanner('resend')}
    </Button>
  );
  if (resend.name === 'failed') {
    return (
      <InlineAlert severity="error" role="alert" action={action}>
        {resend.message}
      </InlineAlert>
    );
  }
  return (
    <InlineAlert severity="warning" action={action}>
      {t('unconfirmed')}
    </InlineAlert>
  );
}
