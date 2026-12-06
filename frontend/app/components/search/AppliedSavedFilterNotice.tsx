'use client';

import { useTranslations } from 'next-intl';
import InlineAlert from '@/app/components/patterns/InlineAlert';
import type { SavedFilter } from '@/app/contexts/SavedFiltersContext';
import { EMPTY_SEARCH } from '@/lib/search-query';
import { searchFromFilterData } from './saved-filter-search';

export interface AppliedSavedFilterNoticeProps {
  /** The saved filter the search is now asking for. */
  filter: SavedFilter;
  /** How many properties it found. */
  total: number;
}

/**
 * SPEC-007 frame s7, BR-007-10: said above the results after a saved filter is applied. The
 * saved values are applied as saved, even a neighborhood with no active property today, so an empty
 * result says that nothing was widened (the "Ponta Negra" criterion). The page shows it only while
 * the search still asks for the filter; changing a filter clears it.
 */
export default function AppliedSavedFilterNotice({ filter, total }: AppliedSavedFilterNoticeProps) {
  const t = useTranslations('search.saved.applied');
  const asked = searchFromFilterData(filter.filters, EMPTY_SEARCH);
  const [neighborhood] = asked.neighborhood;
  const [city] = asked.city;

  // The neighborhood is blamed only when it is the one narrowing beyond its city and state: any
  // other criterion could be what empties the result, and saying otherwise would be false.
  const onlyNeighborhoodNarrows =
    asked.neighborhood.length === 1 &&
    asked.city.length === 1 &&
    asked.propertyType.length === 0 &&
    asked.modality.length === 0 &&
    asked.paymentMethods.length === 0 &&
    asked.occupancy === null &&
    asked.minPrice === null &&
    asked.maxPrice === null &&
    asked.minDiscount === null;

  let message = t('found');
  if (total === 0) {
    message = onlyNeighborhoodNarrows
      ? t('neighborhoodEmpty', { neighborhood: neighborhood ?? '', city: city ?? '' })
      : t('empty');
  }
  return (
    <InlineAlert severity="info" role="status" title={t('title', { name: filter.name })}>
      {message}
    </InlineAlert>
  );
}
