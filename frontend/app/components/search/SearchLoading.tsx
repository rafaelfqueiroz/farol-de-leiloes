'use client';

import { useTranslations } from 'next-intl';
import PageHeader from '@/app/components/patterns/PageHeader';
import PageShell from '@/app/components/patterns/PageShell';
import SearchResultsSkeleton from './SearchResultsSkeleton';

/** DS-19, frame "Carregando": the real title over the card skeletons, until the URL is read. */
export default function SearchLoading() {
  const t = useTranslations('search');
  return (
    <PageShell>
      <PageHeader title={t('title')} summary={t('subtitle')} />
      <SearchResultsSkeleton />
    </PageShell>
  );
}
