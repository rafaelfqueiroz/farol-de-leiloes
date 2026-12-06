import { useTranslations } from 'next-intl';
import { useAuctionLabels } from '@/app/components/auction/labels';
import type { FilterData } from '@/app/contexts/SavedFiltersContext';
import { formatMoney } from '@/lib/money';
import { EMPTY_SEARCH, SORTS, type Sort } from '@/lib/search-query';
import { searchFromFilterData } from './saved-filter-search';

/**
 * SPEC-007 BR-007-10, BR-007-12: what a saved filter asks for, in words, computed on the client from
 * its `filters` alone (nothing free-text is stored). It is what applying the filter would apply: the
 * values go through the search's own URL rules first (`searchFromFilterData`), and each one is worded
 * as the search's applied-filter chips word it (DS-28), joined with " · ".
 */
export function useSavedFilterSummary() {
  const t = useTranslations('search');
  const tCard = useTranslations('auctionCard');
  const tSaved = useTranslations('savedFilters');
  const labels = useAuctionLabels();

  const summary = (data: FilterData): string => {
    const search = searchFromFilterData(data, EMPTY_SEARCH);
    const parts: string[] = [];
    if (search.state !== null) parts.push(t('chips.state', { value: search.state }));
    for (const city of search.city) parts.push(t('chips.city', { value: city }));
    for (const name of search.neighborhood) parts.push(t('chips.neighborhood', { value: name }));
    for (const type of search.propertyType) parts.push(t('chips.propertyType', { value: type }));
    for (const modality of search.modality) {
      parts.push(t('chips.modality', { value: labels.modality(modality) }));
    }
    for (const method of search.paymentMethods) {
      parts.push(t('chips.paymentMethods', { value: labels.paymentMethod(method) }));
    }
    if (search.occupancy !== null) {
      parts.push(t('chips.occupancy', { value: tCard(`occupancy.${search.occupancy}`) }));
    }
    if (search.minDiscount !== null) {
      parts.push(
        t('chips.minDiscount', {
          value: t('filters.minDiscount.option', { percent: search.minDiscount }),
        }),
      );
    }
    if (search.minPrice !== null) {
      parts.push(t('chips.minPrice', { value: formatMoney(search.minPrice) }));
    }
    if (search.maxPrice !== null) {
      parts.push(t('chips.maxPrice', { value: formatMoney(search.maxPrice) }));
    }
    return parts.length === 0 ? tSaved('allProperties') : parts.join(' · ');
  };

  /** The sort it was saved with, worded as the search's own; null when it has none or an unknown one. */
  const sortLabel = (data: FilterData): string | null => {
    const sort = data.sort;
    return typeof sort === 'string' && (SORTS as readonly string[]).includes(sort)
      ? t(`sort.options.${sort as Sort}`)
      : null;
  };

  return { summary, sortLabel };
}
