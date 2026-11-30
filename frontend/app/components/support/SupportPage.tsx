'use client';

import Box from '@mui/material/Box';
import MuiLink from '@mui/material/Link';
import Stack from '@mui/material/Stack';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import PageHeader from '@/app/components/patterns/PageHeader';
import PageShell from '@/app/components/patterns/PageShell';
import { useAuth } from '@/app/contexts/AuthContext';
import ContactCard from './ContactCard';
import Faq from './Faq';
import MyRequests from './MyRequests';
import RequestForm from './RequestForm';
import { useSupportEmail } from './use-support-email';

/**
 * SPEC-009 BR-009-01..BR-009-09 (frames of /support, approved on #9): public. The questions and the
 * email contact are for everyone; the form and "Minhas solicitações" depend on the account. DS-14:
 * the questions beside the contact and the form from `lg`, one column below.
 */
export default function SupportPage() {
  const t = useTranslations('support');
  const { user, loading, sessionLookupFailed } = useAuth();
  const contact = useSupportEmail();
  const [sentCount, setSentCount] = useState(0);
  // BR-009-04: the API serves requests to a confirmed account only
  const member = !loading && user !== null && user.emailVerified !== false;
  const email = contact.state.name === 'ready' ? contact.state.email : t('contact.fallback');

  return (
    <PageShell width="app">
      <PageHeader
        title={t('title')}
        summary={
          <>
            {t('intro')}
            {member ? (
              <>
                {' '}
                <MuiLink href="#mine" variant="subtitle2" underline="always">
                  {t('myRequestsLink')}
                </MuiLink>
              </>
            ) : null}
          </>
        }
      />
      <Box
        sx={(theme) => ({
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr)',
          [theme.breakpoints.up('lg')]: {
            gridTemplateColumns: `minmax(0, 1fr) ${theme.spacing(50)}`,
          },
          gap: 3,
          alignItems: 'start',
        })}
      >
        <Faq email={email} openFirst={!loading && !user && !sessionLookupFailed} />
        <Stack spacing={2} sx={{ minWidth: 0 }}>
          <ContactCard state={contact.state} retry={contact.retry} />
          {/* the draft, the ticked permission and the confirmation belong to one account */}
          <RequestForm
            key={user?._id ?? 'guest'}
            email={email}
            onSent={() => setSentCount((count) => count + 1)}
          />
        </Stack>
      </Box>
      {/* a new request reads the list again, from its first page */}
      {member ? <MyRequests key={`${user._id}-${sentCount}`} supportEmail={email} /> : null}
    </PageShell>
  );
}
