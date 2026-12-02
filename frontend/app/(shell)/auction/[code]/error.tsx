'use client';

import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import ErrorState from '@/app/components/patterns/ErrorState';
import PageShell from '@/app/components/patterns/PageShell';
import { reportClientError } from '@/lib/report-client-error';

/**
 * DS-19 (SPEC-005 frame "Erro"): the API could not be reached or broke. Never shown as "not found":
 * that is `not-found.tsx` and BR-005-24. The text is the catalogue's (AR-39); the exception only
 * goes to the error report, name and message (SC-15). DS-15: a full-page state's title is the h1.
 */
export default function AuctionError({ error, reset }: { error: Error; reset: () => void }) {
  const t = useTranslations('auctionDetail.error');

  useEffect(() => {
    reportClientError(error, { where: 'auction/[code] page' });
  }, [error]);

  return (
    <PageShell width="reading">
      <ErrorState title={t('title')} message={t('message')} onRetry={reset} titleComponent="h1" />
    </PageShell>
  );
}
