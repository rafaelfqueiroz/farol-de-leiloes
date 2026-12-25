'use client';

import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
  ReactNode,
} from 'react';
import {
  apiFetch,
  apiJson,
  bumpAuthGeneration,
  currentAuthGeneration,
  holdSignInsUntil,
  isDeactivatedRefusal,
  onAccountDeactivated,
  onSessionEnded,
  onTermsAcceptanceRequired,
} from '@/lib/api-client';
import { forgetSearch } from '@/app/components/admin/last-search';
import { goToDeactivatedSignIn } from '@/lib/deactivated-session';
import type { AcceptedVersions } from '@/lib/legal';
import { UNSUBSCRIBE_PAGE } from '@/lib/unsubscribe';
import { forgetEmailLinkReturn } from '@/lib/email-link-return';
import { reportClientError } from '@/lib/report-client-error';

interface User {
  _id: string;
  email: string;
  name: string;
  providers: string[];
  emailVerified: boolean;
  /** The plan tier until SPEC-012; a legacy `'admin'` is no plan (SPEC-002 BR-002-23). */
  role: string;
  subscriptionStatus?: string | null;
  phone?: string;
  /** SPEC-002 DL-002-05: the admin capability, in the sign-in answer and in /api/auth/me. */
  isAdmin?: boolean;
  /** SPEC-002 BR-002-14: derived by the server on each /api/auth/me; absent in a sign-in answer. */
  personas?: string[];
  /**
   * SPEC-010 BR-010-05: the account has not accepted the current terms or privacy policy; the
   * interface asks (the one re-acceptance dialog). Also set when any call answers
   * TERMS_ACCEPTANCE_REQUIRED. Absent in a sign-in answer; read from /api/auth/me right after it.
   */
  termsAcceptanceRequired?: boolean;
  /** The documents still to accept; empty when `termsAcceptanceRequired` is false. */
  documents?: { type: string; version: string }[];
  /** SPEC-010 BR-010-27: true until the account answers the one-time WhatsApp question. */
  whatsappPromptPending?: boolean;
}

/** What the sign-up form sends beside `acceptTerms: true` (SPEC-010 BR-010-01, BR-010-27). */
export interface SignupConsent extends AcceptedVersions {
  whatsappConsent: boolean;
}

interface AuthContextType {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (
    email: string,
    password: string,
    name: string,
    consent: SignupConsent,
  ) => Promise<void>;
  logout: () => Promise<void>;
  loadUser: () => Promise<void>;
  refreshUser: () => Promise<void>;
  isAuthenticated: boolean;
  emailVerified: boolean;
  role: string;
  /**
   * SPEC-002: capability flags for what the interface shows. UX only; the server checks every
   * request on its own (AR-51, BR-002-10).
   */
  isAdmin: boolean;
  personas: string[];
  hasSubscription: boolean;
  /**
   * Sends the confirmation link again. Resolves with the seconds the API gives before another one
   * can be asked, or null when it gives none (SC-04).
   */
  resendVerificationEmail: () => Promise<number | null>;
  checkVerificationStatus: () => Promise<void>;
  /**
   * The last `GET /api/auth/me` could not say who is signed in (the API or the network failed), so
   * "no user" does not mean "a visitor". SPEC-009 frame "Falha ao verificar a conta".
   */
  sessionLookupFailed: boolean;
  /**
   * The person chose to sign out (`logout`), as opposed to a session that ended by itself or a
   * visitor who never signed in. The guard of the signed-in pages reads it: a chosen sign-out goes
   * to the plain /login, the others keep the page as `next`. Cleared by the next sign-in.
   */
  signedOutByChoice: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [sessionLookupFailed, setSessionLookupFailed] = useState(false);
  const [signedOutByChoice, setSignedOutByChoice] = useState(false);

  // The newest lookup; an older one that is still in flight has been superseded.
  const lookups = useRef(0);

  // SC-02: there is no token in the browser to read. "Signed in" is whatever `GET /api/auth/me`
  // answers for the session cookie the browser sends by itself.
  //
  // BR-001-18: a lookup starts a new auth generation, so the answers of earlier calls are stale
  // from here on. Its own answer is stale, and ignored (the user is neither set nor cleared), when
  // the session changed while it was in flight (a sign-in during the first visit's lookup, which
  // would otherwise be undone by the lookup's anonymous answer) or a newer lookup started.
  const loadUser = useCallback(async () => {
    const lookup = ++lookups.current;
    bumpAuthGeneration();
    const generation = currentAuthGeneration();
    try {
      const response = await apiFetch('/api/auth/me');
      if (currentAuthGeneration() !== generation || lookups.current !== lookup) return;
      // a 401 is an answer ("nobody"); anything else that is not the user is not knowing
      setSessionLookupFailed(!response.ok && response.status !== 401);
      if (response.ok) {
        // GET /auth/me answers with `userId` (CurrentUserResponseDto), the sign-in answers with
        // `_id` (UserProfileResponseDto): the app keys its per-account state on `_id`.
        const { userId, ...rest }: { userId: string } & Omit<User, '_id'> = await response.json();
        if (currentAuthGeneration() !== generation || lookups.current !== lookup) return;
        setUser({ ...rest, _id: userId });
        setSignedOutByChoice(false);
      }
      // a 401 UNAUTHENTICATED reaches `onSessionEnded` below; any other failure keeps the user
    } catch (error) {
      reportClientError(error, { where: 'AuthContext.loadUser' });
      if (lookups.current === lookup) setSessionLookupFailed(true);
    } finally {
      // a superseded lookup leaves `loading` to the newer one
      if (lookups.current === lookup) setLoading(false);
    }
  }, []);

  // Builds before the cookie session kept the token in localStorage. It is not read any more (and
  // the server refuses old tokens), but it must not sit there for a script to find (SC-02).
  useEffect(() => {
    try {
      window.localStorage.removeItem('token');
    } catch {
      // storage blocked: nothing to remove
    }
  }, []);

  // The session ended anywhere in the app (expired, revoked, signed out elsewhere): drop the user.
  // Answers of calls made under that session are stale from now on.
  useEffect(
    () =>
      onSessionEnded(() => {
        bumpAuthGeneration();
        setUser(null);
      }),
    [],
  );

  // SPEC-009 BR-009-20: the session was refused because the account was deactivated. The refused
  // request may be old: by now the cookie can belong to a newer sign-in (another tab), and signing
  // out ends whatever the cookie holds. So `GET /api/auth/me` is asked again, and only a cookie
  // still refused for the same reason is cleared (SC-02); the sign-in page then says why. While
  // this runs the context stays `loading` and no call that starts a session leaves the browser.
  const endingRefusedSession = useRef(false);
  const [endingSession, setEndingSession] = useState(false);

  useEffect(() => {
    // true when the browser is leaving for the sign-in page
    const signOutIfStillRefused = async (): Promise<boolean> => {
      try {
        const current = await apiFetch('/api/auth/me');
        if (!(await isDeactivatedRefusal(current))) {
          await loadUser(); // someone else's cookie, or none: show what it says
          return false;
        }
      } catch (error) {
        // whose cookie it is cannot be told, so nothing is cleared; the next call asks again
        reportClientError(error, { where: 'AuthContext.accountDeactivated' });
        return false;
      }
      try {
        await apiFetch('/api/auth/logout', { method: 'POST' });
      } catch (error) {
        reportClientError(error, { where: 'AuthContext.accountDeactivated' });
      }
      // a full-page load drops everything in memory; already there, only the user goes. SPEC-008
      // BR-008-12: the public unsubscribe page is never left, so there only the user goes too.
      if (window.location.pathname !== UNSUBSCRIBE_PAGE && goToDeactivatedSignIn()) return true;
      setUser(null);
      return false;
    };

    return onAccountDeactivated(() => {
      // the answer of the second question, and other late refusals, are this same one
      if (endingRefusedSession.current) return;
      endingRefusedSession.current = true;
      bumpAuthGeneration();
      setEndingSession(true);
      const done = signOutIfStillRefused().then((leaving) => {
        endingRefusedSession.current = false;
        // leaving: nothing is usable again before the new page loads
        if (!leaving) setEndingSession(false);
      });
      holdSignInsUntil(done);
    });
  }, [loadUser]);

  // SC-15: what an admin searched for does not outlive their session in this tab.
  const searchedBy = useRef<string | null>(null);
  useEffect(() => {
    if (searchedBy.current !== null && searchedBy.current !== user?._id) forgetSearch();
    searchedBy.current = user?._id ?? null;
  }, [user?._id]);

  // Load user on mount
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the session lives in a cookie and the API (external systems); the first read can only happen after mount
    void loadUser();
  }, [loadUser]);

  // The sign-in and registration answers carry the profile only: no `personas`, which the server
  // derives on each GET /api/auth/me (SPEC-002 BR-002-14). The pages decide what to offer from them
  // (an office member's plan, the navigation, the billing notice), so they are read BEFORE the
  // sign-in resolves and the caller navigates; a failed read leaves the profile as the answer had it.
  // It does not start a new session lookup (no generation bump, no loading): it asks /me once and
  // merges the two capability fields, and only if the session it was asked under is still current.
  // SPEC-010: it also reads what the sign-in answer lacks about the documents and the one-time
  // WhatsApp question, so a sign-in under a pending version opens the re-acceptance dialog at once.
  const mergeAccountState = async (expectedId?: string) => {
    const generation = currentAuthGeneration();
    try {
      const response = await apiFetch('/api/auth/me');
      if (!response.ok) return;
      const me: {
        isAdmin?: boolean;
        personas?: string[];
        termsAcceptanceRequired?: boolean;
        documents?: User['documents'];
        whatsappPromptPending?: boolean;
      } = await response.json();
      if (currentAuthGeneration() !== generation) return;
      setUser((current) =>
        current && (expectedId === undefined || current._id === expectedId)
          ? {
              ...current,
              ...(Array.isArray(me.personas) ? { personas: me.personas } : {}),
              ...(typeof me.isAdmin === 'boolean' ? { isAdmin: me.isAdmin } : {}),
              ...(typeof me.termsAcceptanceRequired === 'boolean'
                ? { termsAcceptanceRequired: me.termsAcceptanceRequired }
                : {}),
              ...(Array.isArray(me.documents) ? { documents: me.documents } : {}),
              ...(typeof me.whatsappPromptPending === 'boolean'
                ? { whatsappPromptPending: me.whatsappPromptPending }
                : {}),
            }
          : current,
      );
    } catch (error) {
      reportClientError(error, { where: 'AuthContext.mergeAccountState' });
    }
  };

  // SPEC-010 BR-010-05: some call was refused with TERMS_ACCEPTANCE_REQUIRED. The dialog opens at
  // once; /api/auth/me (always allowed) then says which documents.
  useEffect(
    () =>
      onTermsAcceptanceRequired(() => {
        setUser((current) =>
          current && current.termsAcceptanceRequired !== true
            ? { ...current, termsAcceptanceRequired: true }
            : current,
        );
        void mergeAccountState();
      }),
    [],
  );

  // The BFF has set the cookie from the backend's token; the answer carries the user only.
  const login = async (email: string, password: string) => {
    const data = await apiJson<{ user: User }>('/api/auth/login', {
      method: 'POST',
      json: { email, password },
    });
    bumpAuthGeneration(); // BR-001-18: calls started before this sign-in are stale now
    forgetEmailLinkReturn(); // SC-02: a page kept by an earlier session is not this account's
    setUser(data.user);
    setSignedOutByChoice(false);
    await mergeAccountState(data.user._id);
  };

  const register = async (
    email: string,
    password: string,
    name: string,
    consent: SignupConsent,
  ) => {
    const data = await apiJson<{ user: User }>('/api/auth/register', {
      method: 'POST',
      // BR-001-02: the form only submits once the terms are accepted. SPEC-010 BR-010-01: with
      // the versions the person was shown, and the separate, optional WhatsApp choice (BR-010-27).
      json: { email, password, name, acceptTerms: true, ...consent },
    });
    bumpAuthGeneration(); // BR-001-18: calls started before this registration are stale now
    setUser(data.user);
    setSignedOutByChoice(false);
    await mergeAccountState(data.user._id);
  };

  const logout = async () => {
    try {
      // the BFF ends the session on the server and always clears the cookie
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch (error) {
      reportClientError(error, { where: 'AuthContext.logout' });
    } finally {
      bumpAuthGeneration(); // BR-001-18: calls started under the ended session are stale now
      forgetEmailLinkReturn(); // SC-02, BR-005-03: the e-mail link return page ends with the session
      // set with the user, in one render, so the guard of the open page sees both (SPEC-008 #8)
      setSignedOutByChoice(true);
      setUser(null);
    }
  };

  const resendVerificationEmail = async () => {
    const answer = await apiJson<{ retryAfterSeconds?: number }>('/api/auth/resend-verification', {
      method: 'POST',
    });
    return answer.retryAfterSeconds ?? null;
  };

  const checkVerificationStatus = async () => {
    // BR-001-18: the answer is for the session it was asked under; a later sign-out or sign-in
    // makes it stale, and it must not bring a signed-out user back or change another account.
    const generation = currentAuthGeneration();
    const startedFor = user?._id;
    const response = await apiFetch('/api/auth/verification-status');
    if (currentAuthGeneration() !== generation) return;

    if (response.ok) {
      const data: { emailVerified: boolean; providers: string[] } = await response.json();
      if (currentAuthGeneration() !== generation) return;
      setUser((current) => {
        if (!current || current._id !== startedFor) return current;
        // an unchanged answer keeps the same object, so nothing re-renders
        const same =
          data.emailVerified === current.emailVerified &&
          JSON.stringify(data.providers) === JSON.stringify(current.providers);
        return same
          ? current
          : { ...current, emailVerified: data.emailVerified, providers: data.providers };
      });
    }
  };

  const emailVerified = user?.emailVerified ?? false;
  const role = user?.role ?? 'free';
  const isAdmin = user?.isAdmin === true;
  const personas = user?.personas ?? [];
  const hasSubscription = user?.subscriptionStatus === 'active';

  const refreshUser = useCallback(async () => {
    await loadUser();
  }, [loadUser]);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading: loading || endingSession,
        login,
        register,
        logout,
        loadUser,
        refreshUser,
        isAuthenticated: !!user,
        emailVerified,
        role,
        isAdmin,
        personas,
        hasSubscription,
        resendVerificationEmail,
        checkVerificationStatus,
        sessionLookupFailed,
        signedOutByChoice,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
