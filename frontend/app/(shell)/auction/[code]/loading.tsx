import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import Skeleton from '@mui/material/Skeleton';
import Stack from '@mui/material/Stack';
import { visuallyHidden } from '@mui/utils';
import { useTranslations } from 'next-intl';
import PageShell from '@/app/components/patterns/PageShell';

/**
 * DS-19 (SPEC-005 frame "Carregando"): skeletons shaped like the page (heading, gallery, price
 * card, sections), in the same grid, named for assistive technology; no spinner.
 */
export default function AuctionLoading() {
  const t = useTranslations('auctionDetail');
  return (
    <PageShell width="app">
      <Box role="status" aria-busy="true" aria-label={t('loading')} sx={{ display: 'contents' }}>
        <Box component="span" sx={visuallyHidden}>
          {t('loading')}
        </Box>
        <Stack spacing={1}>
          <Skeleton variant="text" width="30%" />
          <Skeleton variant="text" width="60%" height={48} />
          <Skeleton variant="text" width="35%" />
        </Stack>
        <Box
          sx={{
            display: 'grid',
            gap: 3,
            alignItems: 'start',
            gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 1fr) 22.5rem' },
          }}
        >
          <Skeleton variant="rounded" sx={{ aspectRatio: '16 / 10', height: 'auto' }} />
          <Card sx={{ p: 2 }}>
            <Skeleton variant="text" width="40%" />
            <Skeleton variant="text" width="70%" height={48} />
            <Skeleton variant="rounded" height={120} sx={{ mt: 1 }} />
          </Card>
          <Stack spacing={3}>
            {[0, 1, 2].map((index) => (
              <Card key={index} sx={{ p: 3 }}>
                <Skeleton variant="text" width="30%" height={32} />
                <Skeleton variant="text" />
                <Skeleton variant="text" width="80%" />
              </Card>
            ))}
          </Stack>
        </Box>
      </Box>
    </PageShell>
  );
}
