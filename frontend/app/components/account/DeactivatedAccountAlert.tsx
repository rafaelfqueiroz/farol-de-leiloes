'use client';

import BlockOutlined from '@mui/icons-material/BlockOutlined';
import Alert from '@mui/material/Alert';
import AlertTitle from '@mui/material/AlertTitle';
import MuiLink from '@mui/material/Link';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReactNode, Ref } from 'react';
import { useSupportEmail } from '@/app/components/support/use-support-email';

/**
 * SPEC-009 BR-009-20 (frame "Entrar com conta desativada"; points 9 and 10 of #9): what the sign-in
 * page says of a deactivated account, by password or Google, and to a person whose session was
 * refused for it: that it is deactivated and where to write, never why. The address is the one the
 * API publishes, as text in the sentence; until it is known, the support page is named instead.
 */
export default function DeactivatedAccountAlert({ ref }: { ref?: Ref<HTMLDivElement> }) {
  const t = useTranslations('login.deactivated');
  const { state } = useSupportEmail();
  const linkTo = (href: string) => {
    const ContactLink = (chunks: ReactNode) => (
      <MuiLink
        component={href.startsWith('mailto:') ? 'a' : Link}
        href={href}
        underline="always"
        sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}
      >
        {chunks}
      </MuiLink>
    );
    return ContactLink;
  };

  return (
    <Alert severity="error" icon={<BlockOutlined />} ref={ref} tabIndex={-1}>
      <AlertTitle>{t('title')}</AlertTitle>
      {state.name === 'ready'
        ? t.rich('text', { email: state.email, link: linkTo(`mailto:${state.email}`) })
        : t.rich('textWithoutEmail', { link: linkTo('/support') })}
    </Alert>
  );
}
