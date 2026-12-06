'use client';

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  ReactNode,
} from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from './AuthContext';
import { useReloadOnUserChange } from './use-reload-on-user-change';
import { apiFetch } from '@/lib/api-client';
import { ApiError, isEmailVerificationRequired, readApiError } from '@/lib/api-error';
import { useAccountPrompt } from '@/app/components/account/AccountPrompt';
import { reportClientError } from '@/lib/report-client-error';
import type { AuctionRecord } from '@/lib/auction';
import { withNext } from '@/lib/safe-redirect';

interface FavoritesContextType {
  /**
   * The code of every favourite, from `GET /favorites/codes` (AR-35): enough for a heart's state
   * and the sidebar count, so the full favourites are never loaded at once. The list page reads
   * the paginated `GET /favorites` itself and reloads when this changes.
   */
  favoriteCodes: string[];
  isFavorite: (code: string) => boolean;
  toggleFavorite: (auction: Pick<AuctionRecord, 'code'>) => void;
  /** DELETE by code; true when the favourite is gone (BR-007-03), false when it stayed. */
  removeFavorite: (code: string) => Promise<boolean>;
  /**
   * POST the code, idempotent (BR-007-04): the "Desfazer" of the list page. True when the code is a
   * favourite, false when it is not (a refusal, a failure, a session that ended).
   */
  addFavorite: (code: string) => Promise<boolean>;
  loading: boolean;
}

const FavoritesContext = createContext<FavoritesContextType | undefined>(undefined);

/**
 * BR-005-03: where a session that ended mid-action sends the person: the sign-in, with the page
 * they were on (path and query) to come back to. Read when it happens, from the address, so the
 * provider needs no router hooks; the home page is the default and needs no `next`.
 */
const isAuctionNotFound = (error: unknown) =>
  error instanceof ApiError && error.code === 'AUCTION_NOT_FOUND';

function loginForCurrentPage(): string {
  const here = `${window.location.pathname}${window.location.search}`;
  return withNext('/login', here === '/' ? null : here);
}

export function FavoritesProvider({ children }: { children: ReactNode }) {
  const [favoriteCodes, setFavoriteCodes] = useState<string[]>([]);
  const codeSet = useMemo(() => new Set(favoriteCodes), [favoriteCodes]);
  const [loading, setLoading] = useState(true);
  const router = useRouter();
  const { show: showAccountPrompt, prompt: accountPrompt } = useAccountPrompt();
  // SC-02: "signed in" is the user AuthContext loaded; the session cookie is not readable here
  const { user } = useAuth();

  // #42: only the latest load (or clear) may write, so a slow response for a previous user
  // cannot overwrite the current one's favourites
  const latestRequest = useRef(0);
  // #42: bumped on every account change (sign-out, another user). A mutation started under an
  // older generation must not touch state: its response belongs to the previous account.
  const accountGeneration = useRef(0);

  const loadFavorites = useCallback(async () => {
    const request = ++latestRequest.current;
    const isLatest = () => request === latestRequest.current;
    try {
      setLoading(true);
      const response = await apiFetch('/api/favorites/codes');
      if (response.ok) {
        const data: { codes: string[] } = await response.json();
        if (isLatest()) setFavoriteCodes(data.codes);
      } else if (response.status === 401 && isLatest()) {
        // Unauthorized - clear favorites
        setFavoriteCodes([]);
      } else {
        throw await readApiError(response);
      }
    } catch (error) {
      if (!isLatest()) return;
      // BR-001-04: an unconfirmed account has no favourites to read; the shell banner says why
      if (isEmailVerificationRequired(error)) setFavoriteCodes([]);
      else reportClientError(error, { where: 'FavoritesContext.load' });
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, []);

  const clearFavorites = useCallback(() => {
    latestRequest.current++;
    accountGeneration.current++;
    setFavoriteCodes([]);
    setLoading(false);
  }, []);

  // #42: fetch once a user is signed in, reload on a change of user, clear on sign-out, so
  // the AppShell's Favoritos count matches the page
  useReloadOnUserChange(loadFavorites, clearFavorites);

  const isFavorite = (code: string): boolean => {
    return codeSet.has(code);
  };

  const toggleFavorite = async (auction: Pick<AuctionRecord, 'code'>) => {
    // Check if user is authenticated
    if (!user) {
      // SPEC-005 BR-005-02: a visitor is invited to sign in or create an account, and comes back
      // here (BR-005-03); nothing is saved
      showAccountPrompt('favorite');
      return;
    }

    const exists = isFavorite(auction.code);
    const generation = accountGeneration.current;
    const sameAccount = () => generation === accountGeneration.current;

    if (exists) {
      // Remove from favorites
      try {
        const response = await apiFetch(`/api/favorites/${encodeURIComponent(auction.code)}`, {
          method: 'DELETE',
        });
        if (!sameAccount()) return; // #42: started by an account that has since signed out
        if (response.ok || response.status === 204) {
          setFavoriteCodes((prev) => prev.filter((code) => code !== auction.code));
        } else if (response.status === 401) {
          // Session ended (apiFetch told the app), redirect to login
          router.push(loginForCurrentPage());
        }
      } catch (error) {
        reportClientError(error, { where: 'FavoritesContext.toggleFavorite' });
      }
    } else {
      // Add to favorites
      try {
        const response = await apiFetch('/api/favorites', {
          method: 'POST',
          // AR-34: the API takes the code alone and refuses any other field with a 400
          json: { code: auction.code },
        });

        if (!sameAccount()) return; // #42: started by an account that has since signed out

        if (response.ok) {
          await response.json();
          if (!sameAccount()) return;
          setFavoriteCodes((prev) =>
            prev.includes(auction.code) ? prev : [...prev, auction.code],
          );
        } else if (response.status === 401) {
          // Session ended (apiFetch told the app), redirect to login
          router.push(loginForCurrentPage());
        } else {
          const error = await readApiError(response);
          // BR-001-04: the action is not done and the banner already says why: no second alert
          if (!isEmailVerificationRequired(error)) {
            reportClientError(error, { where: 'FavoritesContext.toggleFavorite' });
          }
        }
      } catch (error) {
        reportClientError(error, { where: 'FavoritesContext.toggleFavorite' });
      }
    }
  };

  const removeFavorite = async (code: string): Promise<boolean> => {
    const generation = accountGeneration.current;
    try {
      const response = await apiFetch(`/api/favorites/${encodeURIComponent(code)}`, {
        method: 'DELETE',
      });
      // #42: started by an account that has since signed out
      if (generation !== accountGeneration.current) return false;
      if (response.ok || response.status === 204) {
        setFavoriteCodes((prev) => prev.filter((favorite) => favorite !== code));
        return true;
      }
    } catch (error) {
      reportClientError(error, { where: 'FavoritesContext.removeFavorite' });
    }
    return false;
  };

  const addFavorite = async (code: string): Promise<boolean> => {
    const generation = accountGeneration.current;
    try {
      const response = await apiFetch('/api/favorites', {
        method: 'POST',
        // AR-34: the API takes the code alone and refuses any other field with a 400
        json: { code },
      });
      if (generation !== accountGeneration.current) return false;
      if (response.ok) {
        setFavoriteCodes((prev) => (prev.includes(code) ? prev : [...prev, code]));
        return true;
      }
      if (response.status === 401) {
        // Session ended (apiFetch told the app), redirect to login
        router.push(loginForCurrentPage());
      } else {
        const error = await readApiError(response);
        // BR-007-04: a property gone from the base cannot be favourited again, an expected refusal
        if (!isEmailVerificationRequired(error) && !isAuctionNotFound(error)) {
          reportClientError(error, { where: 'FavoritesContext.addFavorite' });
        }
      }
    } catch (error) {
      reportClientError(error, { where: 'FavoritesContext.addFavorite' });
    }
    return false;
  };

  return (
    <FavoritesContext.Provider
      value={{
        favoriteCodes,
        isFavorite,
        toggleFavorite,
        removeFavorite,
        addFavorite,
        loading,
      }}
    >
      {children}
      {accountPrompt}
    </FavoritesContext.Provider>
  );
}

export function useFavorites() {
  const context = useContext(FavoritesContext);
  if (context === undefined) {
    throw new Error('useFavorites must be used within a FavoritesProvider');
  }
  return context;
}
