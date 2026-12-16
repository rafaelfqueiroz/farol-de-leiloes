'use client';

import { createContext, useCallback, useContext, useRef, useState, ReactNode } from 'react';
import { useAuth } from './AuthContext';
import { useReloadOnUserChange } from './use-reload-on-user-change';
import { apiFetch } from '@/lib/api-client';
import { ApiError, isEmailVerificationRequired, readApiError } from '@/lib/api-error';
import { fetchAllPages } from '@/lib/pagination';
import { reportClientError } from '@/lib/report-client-error';

export interface FilterData {
  state?: string;
  city?: string[];
  neighborhood?: string[];
  modality?: string[];
  // The rest of the SPEC-005 search filters and the sort, saved since the owner decision on #5
  // (the search page that fills and applies them is built on top of this type)
  propertyType?: string[];
  paymentMethods?: string[];
  // A saved filter is read as saved (BR-007-10), so these may hold text outside the search's sets;
  // the search revalidates when the filter is applied.
  occupancy?: string;
  // BRL price bounds as money strings ("50000.00"); the API refuses JSON numbers (AR-17)
  minPrice?: string;
  maxPrice?: string;
  // a percentage 0 to 100 as a string ("40.00")
  minDiscount?: string;
  sort?: string;
}

export interface SavedFilter {
  _id: string;
  name: string;
  filters: FilterData;
  createdAt: string;
  updatedAt: string;
  /**
   * SPEC-008 BR-008-14: whether the account is told about new properties in this filter. Off when
   * the filter is saved; an answer without the field (a filter saved before SPEC-008) reads as off.
   */
  alertsEnabled?: boolean;
  /** When the alerts were last turned on, an ISO instant; null (or missing) while they are off. */
  alertsEnabledAt?: string | null;
}

interface SavedFiltersContextType {
  savedFilters: SavedFilter[];
  loading: boolean;
  /** The last load failed: `savedFilters` may be missing items (or stale), never a complete list. */
  loadFailed: boolean;
  isAuthenticated: boolean;
  /**
   * Which account the list belongs to (its id), null while nobody is signed in. A screen that
   * keeps state of its own (a dialog with a filter saved a moment ago) compares it to notice that
   * another account took over, with or without a sign-out in between. Never shown, sent or logged.
   */
  accountKey: string | null;
  /**
   * The most filters one account may keep, as the API last said it (the list's `limit`, or
   * SAVED_FILTER_LIMIT_REACHED's, a setting of the server, AR-43), or null while it has not said:
   * the client never assumes a number.
   */
  limit: number | null;
  saveFilter: (name: string, filters: FilterData) => Promise<SavedFilter | null>;
  /**
   * SPEC-007 BR-007-11: renames; only the name changes. Rejects with the API's `ApiError`
   * (SAVED_FILTER_NAME_TAKEN, SAVED_FILTER_NOT_FOUND, AR-39), null when nobody is signed in.
   */
  renameFilter: (id: string, name: string) => Promise<SavedFilter | null>;
  /**
   * SPEC-008 BR-008-14: turns the alerts of a filter on or off (idempotent). Rejects with the API's
   * `ApiError` (VALIDATION_FAILED when the stored criteria are refused today, TOO_MANY_REQUESTS,
   * SAVED_FILTER_NOT_FOUND, AR-39), null when nobody is signed in.
   */
  setFilterAlerts: (id: string, enabled: boolean) => Promise<SavedFilter | null>;
  deleteFilter: (id: string) => Promise<boolean>;
  refreshFilters: () => Promise<void>;
}

const SavedFiltersContext = createContext<SavedFiltersContextType | undefined>(undefined);

export function SavedFiltersProvider({ children }: { children: ReactNode }) {
  const [savedFilters, setSavedFilters] = useState<SavedFilter[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [limit, setLimit] = useState<number | null>(null);
  // SC-02: "signed in" is the user AuthContext loaded; the session cookie is not readable here
  const { user } = useAuth();
  const isAuthenticated = !!user;

  // #42: only the latest load (or clear) may write, so a slow response for a previous user
  // cannot overwrite the current one's filters
  const latestRequest = useRef(0);
  // #42: bumped on every account change; a save or delete started under an older generation must
  // not touch state, its response belongs to the previous account
  const accountGeneration = useRef(0);

  const loadSavedFilters = useCallback(async () => {
    const request = ++latestRequest.current;
    const isLatest = () => request === latestRequest.current;
    try {
      setLoading(true);
      setLoadFailed(false);
      // AR-35: the endpoint is paginated and the filter picker needs every filter, so they are
      // read page by page
      const items = await fetchAllPages<SavedFilter>('/api/saved-filters', isLatest, (body) => {
        // SPEC-007: the list says how many filters the account may keep (AR-43)
        if (typeof body.limit === 'number') setLimit(body.limit);
      });
      // fetchAllPages rejects instead of returning part of the list, so `items` is complete
      if (isLatest()) setSavedFilters(items);
    } catch (error) {
      if (!isLatest()) return;
      if (
        (error instanceof ApiError && error.status === 401) ||
        isEmailVerificationRequired(error)
      ) {
        // signed out, or BR-001-04: an unconfirmed account has no saved filters (the shell banner
        // says why); neither is a load failure
        setSavedFilters([]);
      } else {
        setLoadFailed(true);
        reportClientError(error, { where: 'SavedFiltersContext.load' });
      }
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, []);

  const clearSavedFilters = useCallback(() => {
    latestRequest.current++;
    accountGeneration.current++;
    setSavedFilters([]);
    setLoadFailed(false);
    setLoading(false);
    setLimit(null);
  }, []);

  // #42: load once a user is signed in, reload on a change of user, clear on sign-out
  useReloadOnUserChange(loadSavedFilters, clearSavedFilters);

  const saveFilter = async (name: string, filters: FilterData): Promise<SavedFilter | null> => {
    if (!user) {
      return null;
    }

    const generation = accountGeneration.current;
    try {
      const response = await apiFetch('/api/saved-filters', {
        method: 'POST',
        json: { name, filters },
      });

      if (response.ok) {
        const newFilter = await response.json();
        // #42: started by an account that has since signed out: nothing of it reaches the next
        if (generation !== accountGeneration.current) return null;
        setSavedFilters((prev) => [newFilter, ...prev]);
        return newFilter;
      } else {
        // AR-39: the caller turns the code (SAVED_FILTER_LIMIT_REACHED, SAVED_FILTER_NAME_TAKEN...)
        // into text
        throw await readApiError(response);
      }
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.code === 'SAVED_FILTER_LIMIT_REACHED' &&
        typeof error.context.limit === 'number' &&
        generation === accountGeneration.current
      ) {
        setLimit(error.context.limit);
      }
      reportClientError(error, { where: 'SavedFiltersContext.saveFilter' });
      throw error;
    }
  };

  const renameFilter = async (id: string, name: string): Promise<SavedFilter | null> => {
    if (!user) {
      return null;
    }

    const generation = accountGeneration.current;
    try {
      const response = await apiFetch(`/api/saved-filters/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        json: { name },
      });
      // AR-39: the caller turns the code (SAVED_FILTER_NAME_TAKEN, SAVED_FILTER_NOT_FOUND) into text
      if (!response.ok) throw await readApiError(response);
      const renamed: SavedFilter = await response.json();
      // #42: started by an account that has since signed out: nothing of it reaches the next
      if (generation !== accountGeneration.current) return null;
      setSavedFilters((prev) => prev.map((f) => (f._id === id ? renamed : f)));
      return renamed;
    } catch (error) {
      reportClientError(error, { where: 'SavedFiltersContext.renameFilter' });
      throw error;
    }
  };

  const setFilterAlerts = async (id: string, enabled: boolean): Promise<SavedFilter | null> => {
    if (!user) {
      return null;
    }

    const generation = accountGeneration.current;
    try {
      const response = await apiFetch(`/api/saved-filters/${encodeURIComponent(id)}/alerts`, {
        method: 'PATCH',
        json: { enabled },
      });
      if (!response.ok) throw await readApiError(response);
      const changed: SavedFilter = await response.json();
      // #42: started by an account that has since signed out: nothing of it reaches the next
      if (generation !== accountGeneration.current) return null;
      // only what this request changes: an answer that arrives late must not put back a name
      // (or anything else) that changed meanwhile
      const { alertsEnabled, alertsEnabledAt, updatedAt } = changed;
      setSavedFilters((prev) =>
        prev.map((f) =>
          f._id === id
            ? {
                ...f,
                ...(alertsEnabled === undefined ? {} : { alertsEnabled }),
                ...(alertsEnabledAt === undefined ? {} : { alertsEnabledAt }),
                ...(updatedAt === undefined ? {} : { updatedAt }),
              }
            : f,
        ),
      );
      return changed;
    } catch (error) {
      // a refusal the person is told about (the criteria the search no longer takes, too many
      // switches, a filter that is gone) is not a fault of ours (SC-15)
      if (!(error instanceof ApiError && [400, 404, 429].includes(error.status))) {
        reportClientError(error, { where: 'SavedFiltersContext.setFilterAlerts' });
      }
      throw error;
    }
  };

  const deleteFilter = async (id: string): Promise<boolean> => {
    if (!user) {
      return false;
    }

    const generation = accountGeneration.current;
    try {
      const response = await apiFetch(`/api/saved-filters/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });

      if (response.ok || response.status === 204) {
        if (generation !== accountGeneration.current) return true; // #42: another account now
        setSavedFilters((prev) => prev.filter((f) => f._id !== id));
        return true;
      }
      // AR-39: a filter the API no longer has (deleted elsewhere) is what the person wanted gone
      if (
        response.status === 404 &&
        (await readApiError(response)).code === 'SAVED_FILTER_NOT_FOUND'
      ) {
        if (generation !== accountGeneration.current) return true;
        setSavedFilters((prev) => prev.filter((f) => f._id !== id));
        return true;
      }
      reportClientError(new Error(`Deleting a filter failed with HTTP ${response.status}`), {
        where: 'SavedFiltersContext.deleteFilter',
      });
      return false;
    } catch (error) {
      reportClientError(error, { where: 'SavedFiltersContext.deleteFilter' });
      return false;
    }
  };

  const refreshFilters = async () => {
    await loadSavedFilters();
  };

  return (
    <SavedFiltersContext.Provider
      value={{
        savedFilters,
        loading,
        loadFailed,
        isAuthenticated,
        accountKey: user?._id ?? null,
        limit,
        saveFilter,
        renameFilter,
        setFilterAlerts,
        deleteFilter,
        refreshFilters,
      }}
    >
      {children}
    </SavedFiltersContext.Provider>
  );
}

export function useSavedFilters() {
  const context = useContext(SavedFiltersContext);
  if (context === undefined) {
    throw new Error('useSavedFilters must be used within a SavedFiltersProvider');
  }
  return context;
}
