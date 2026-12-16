// SPEC-008 BR-008-14: what the saved-filter screens share about the alert switch.
import type { SavedFilter } from '@/app/contexts/SavedFiltersContext';
import { ApiError } from '@/lib/api-error';

/** Whether the alerts of a filter are on; an answer without the field (older documents) reads as off. */
export function alertsAreOn(filter: Pick<SavedFilter, 'alertsEnabled'>): boolean {
  return filter.alertsEnabled === true;
}

/**
 * Why a change of the switch was refused, in the words the screens have for it:
 * - `refused`: 400, the stored criteria are outside what the search accepts today, so turning on
 *   would be refused again until the filter is saved anew from the search;
 * - `tooMany`: 429, more than ten switches a minute for the account (SC-04);
 * - `failed`: anything else (a fault, a lost connection, an answer that is no error body).
 */
export type AlertsFailure = 'refused' | 'tooMany' | 'failed';

export function alertsFailureOf(error: unknown): AlertsFailure {
  if (error instanceof ApiError) {
    if (error.status === 400) return 'refused';
    if (error.status === 429) return 'tooMany';
  }
  return 'failed';
}
