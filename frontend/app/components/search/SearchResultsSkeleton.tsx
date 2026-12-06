'use client';

import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import Skeleton from '@mui/material/Skeleton';
import { useTranslations } from 'next-intl';

/** The grid the result cards sit in, shared by the cards and their skeletons (frame: min 240 px). */
export const resultsGridSx = {
  display: 'grid',
  gap: 2,
  gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
} as const;

function CardSkeleton() {
  return (
    <Card aria-hidden sx={{ minWidth: 0 }}>
      <Skeleton variant="rectangular" sx={{ aspectRatio: '16 / 10', height: 'auto' }} />
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, p: 2 }}>
        <Skeleton width="70%" height={28} />
        <Skeleton width="40%" />
        <Skeleton width="60%" height={36} />
        <Skeleton width="80%" height={24} />
        <Skeleton width="90%" />
      </Box>
    </Card>
  );
}

/**
 * DS-19, frame "Carregando": placeholders in the shape of the cards. The region is announced once
 * ("Carregando imóveis") and the cards themselves are hidden from assistive technology.
 */
export default function SearchResultsSkeleton({
  count = 6,
  label,
}: {
  count?: number;
  /** The announcement of another page that reuses these cards (SPEC-007: "Carregando favoritos"). */
  label?: string;
}) {
  const t = useTranslations('search');
  return (
    <Box role="status" aria-busy="true" aria-label={label ?? t('loading')} sx={resultsGridSx}>
      {Array.from({ length: count }, (_, index) => (
        <CardSkeleton key={index} />
      ))}
    </Box>
  );
}
