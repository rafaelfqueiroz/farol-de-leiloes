'use client';

import Box from '@mui/material/Box';
import { visuallyHidden } from '@mui/utils';
import { useTranslations } from 'next-intl';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ApiError, useApiErrorMessage } from '@/lib/api-error';
import { formatCountdown } from '@/lib/numbers';
import { useAuth } from './AuthContext';
import { useReloadOnUserChange } from './use-reload-on-user-change';

/** A wait the API asked for, counted here for display only: the API decides on every request. */
export interface ResendWait {
  /** Tells one wait from the next. */
  id: number;
  /** As the API gave them. */
  seconds: number;
  secondsLeft: number;
  // when it started, on the monotonic clock and on the wall clock
  startedAt: number;
  startedAtWall: number;
}

// `askedBy` names the place that made the request
type Shared =
  | { name: 'idle' }
  | { name: 'sending'; askedBy: string }
  | { name: 'sent'; askedBy: string; wait: ResendWait | null }
  | { name: 'limited'; askedBy: string; wait: ResendWait; error: unknown }
  | { name: 'failed'; askedBy: string; error: unknown };

const IDLE: Shared = { name: 'idle' };

/** The longest wait taken as one: the API's longest is an hour (SC-04). */
const MAX_WAIT_SECONDS = 2 * 60 * 60;

/** How often the time left is read again; several times a second, so no second is skipped. */
const TICK_MS = 250;

/**
 * The monotonic clock stops on some devices while they sleep, the wall clock can be set back: the
 * one that says more time passed is right in both cases.
 */
function msLeft(wait: ResendWait): number {
  const passed = Math.max(performance.now() - wait.startedAt, Date.now() - wait.startedAtWall);
  return wait.seconds * 1000 - passed;
}

const waitOf = (state: Shared): ResendWait | null =>
  state.name === 'sent' || state.name === 'limited' ? state.wait : null;

/** The state once time has passed: at zero a sent link stays said, a refusal is over. */
function advance(state: Shared, id: number): Shared {
  if ((state.name !== 'sent' && state.name !== 'limited') || state.wait?.id !== id) return state;
  const left = msLeft(state.wait);
  if (left <= 0) return state.name === 'sent' ? { ...state, wait: null } : IDLE;
  const secondsLeft = Math.ceil(left / 1000);
  // the same object while the second has not changed: nothing renders again
  if (secondsLeft === state.wait.secondsLeft) return state;
  return { ...state, wait: { ...state.wait, secondsLeft } };
}

/** What `EMAIL_ALREADY_VERIFIED` does: read the account again, or show its message. */
type WhenVerified = 'refresh' | 'show';

interface ResendVerificationContextType {
  shared: Shared;
  send: (askedBy: string, whenVerified: WhenVerified) => Promise<void>;
}

const ResendVerificationContext = createContext<ResendVerificationContextType | undefined>(
  undefined,
);

const nothingToLoad = () => undefined;

/**
 * SPEC-001 BR-001-04, BR-001-06, SC-04: the request for another confirmation link and the wait
 * that follows it, one per account for the whole app, so every "Reenviar" button agrees and the
 * wait is kept across navigation. Nothing is persisted: after a reload the button starts enabled
 * and the API's refusal starts the countdown again. A change of account clears it all.
 */
export function ResendVerificationProvider({ children }: { children: ReactNode }) {
  const t = useTranslations('account.resend');
  const { user, resendVerificationEmail, refreshUser } = useAuth();
  const [shared, setShared] = useState<Shared>(IDLE);
  const inFlight = useRef(false);
  // bumped on a change of account: the answer of an earlier one is dropped
  const generation = useRef(0);
  const waits = useRef(0);

  const clear = useCallback(() => {
    generation.current += 1;
    inFlight.current = false;
    setShared(IDLE);
  }, []);
  useReloadOnUserChange(nothingToLoad, clear);

  const startWait = (seconds: unknown): ResendWait | null => {
    // `!(seconds > 0)` refuses NaN too; the ceiling refuses Infinity and numbers too big to count
    if (typeof seconds !== 'number' || !(seconds > 0)) return null;
    const whole = Math.ceil(seconds);
    if (whole > MAX_WAIT_SECONDS) return null;
    waits.current += 1;
    return {
      id: waits.current,
      seconds: whole,
      secondsLeft: whole,
      startedAt: performance.now(),
      startedAtWall: Date.now(),
    };
  };

  const send = async (askedBy: string, whenVerified: WhenVerified) => {
    if (inFlight.current) return;
    inFlight.current = true;
    const startedUnder = generation.current;
    const stale = () => generation.current !== startedUnder;
    setShared({ name: 'sending', askedBy });
    try {
      const seconds = await resendVerificationEmail();
      if (stale()) return;
      setShared({ name: 'sent', askedBy, wait: startWait(seconds) });
    } catch (error: unknown) {
      if (stale()) return;
      const refusal = error instanceof ApiError ? error : null;
      if (refusal?.code === 'EMAIL_ALREADY_VERIFIED' && whenVerified === 'refresh') {
        await refreshUser();
        if (!stale()) setShared(IDLE);
        return;
      }
      const wait =
        refusal?.code === 'CONFIRMATION_RESEND_LIMITED'
          ? startWait(refusal.context.retryAfterSeconds)
          : null;
      setShared(
        wait ? { name: 'limited', askedBy, wait, error } : { name: 'failed', askedBy, error },
      );
    } finally {
      if (!stale()) inFlight.current = false;
    }
  };

  const wait = waitOf(shared);
  const waitId = wait?.id;
  useEffect(() => {
    if (waitId === undefined) return;
    const tick = () => setShared((current) => advance(current, waitId));
    const timer = setInterval(tick, TICK_MS);
    // a hidden tab's timers run late: catch up as soon as it is shown
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [waitId]);

  return (
    <ResendVerificationContext.Provider value={{ shared, send }}>
      {children}
      {/* DS-21: the wait is said once, as it starts; the ticking buttons are not live. It is on
          the page before there is anything to say, or a screen reader would not hear it. */}
      {user?.emailVerified === false ? (
        <Box component="span" role="status" sx={visuallyHidden}>
          {wait ? t('wait', { time: formatCountdown(wait.seconds) }) : ''}
        </Box>
      ) : null}
    </ResendVerificationContext.Provider>
  );
}

function useResendContext(): ResendVerificationContextType {
  const context = useContext(ResendVerificationContext);
  if (context === undefined) {
    throw new Error('useResendVerification must be used within a ResendVerificationProvider');
  }
  return context;
}

export type ResendState =
  { name: 'idle' | 'sending' | 'sent' } | { name: 'limited' | 'failed'; message: string };

/**
 * For a place that offers "Reenviar": what there is to show and the request itself. A sent link and
 * a refusal by the account's limit are shown by every such place; any other failure only by the one
 * that asked. `announces` is false where another place asked, so a result is read once.
 */
export function useResendVerification(whenVerified: WhenVerified = 'refresh'): {
  resend: ResendState;
  announces: boolean;
  sendLink: () => Promise<void>;
} {
  const id = useId();
  const apiErrorMessage = useApiErrorMessage();
  const { shared, send } = useResendContext();
  const announces = shared.name === 'idle' || shared.askedBy === id;

  let resend: ResendState;
  if (shared.name === 'limited' || (shared.name === 'failed' && announces)) {
    resend = { name: shared.name, message: apiErrorMessage(shared.error) };
  } else {
    resend = { name: shared.name === 'failed' ? 'idle' : shared.name };
  }

  return { resend, announces, sendLink: () => send(id, whenVerified) };
}

/** For the button itself: whether a request is running, and the wait after it. */
export function useResendWait(): { busy: boolean; wait: ResendWait | null } {
  const { shared } = useResendContext();
  return { busy: shared.name === 'sending', wait: waitOf(shared) };
}
