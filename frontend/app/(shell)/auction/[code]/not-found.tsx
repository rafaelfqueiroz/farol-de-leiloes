'use client';

import HomeWorkOutlined from '@mui/icons-material/HomeWorkOutlined';
import SearchIcon from '@mui/icons-material/Search';
import Button from '@mui/material/Button';
import NextLink from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import EmptyState from '@/app/components/patterns/EmptyState';
import PageShell from '@/app/components/patterns/PageShell';
import { isAuctionCode } from '@/lib/auction';

/**
 * SPEC-005 frame "Imóvel não encontrado" (BR-005-24): a number the platform has never imported.
 * Rendered inside the (shell) layout, so the AppShell (guest or signed in) frames it (#42). The
 * number comes from the route, and only when it is a Caixa number: anything else is not echoed
 * (SC-17). DS-15: a full-page state has no PageHeader, so its title is the page's h1.
 */
export default function AuctionNotFound() {
  const t = useTranslations('notFound.auction');
  const segment = usePathname().split('/').filter(Boolean).at(-1);
  const code = isAuctionCode(segment) ? segment : null;

  return (
    <PageShell width="reading">
      <EmptyState
        icon={HomeWorkOutlined}
        title={t('title')}
        description={code ? t('description', { code }) : t('descriptionNoCode')}
        titleComponent="h1"
        actions={
          <Button
            component={NextLink}
            href="/search"
            variant="contained"
            size="large"
            startIcon={<SearchIcon />}
          >
            {t('action')}
          </Button>
        }
      />
    </PageShell>
  );
}
