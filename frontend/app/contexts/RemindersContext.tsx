'use client';

import { createContext, useContext, useState, useRef, ReactNode, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from './AuthContext';
import { useReloadOnUserChange } from './use-reload-on-user-change';
import { apiFetch } from '@/lib/api-client';
import { ApiError, isEmailVerificationRequired, readApiError } from '@/lib/api-error';
import { fetchAllPages } from '@/lib/pagination';
import { reportClientError } from '@/lib/report-client-error';

/** BR-007-17: where a reminder is in its life. SENDING is the moment the e-mail is going out. */
export type ReminderState = 'SCHEDULED' | 'SENDING' | 'SENT' | 'FAILED' | 'CANCELLED';
/** BR-007-18: why a reminder was cancelled by the system; null for one the person deleted or never cancelled. */
export type ReminderCancelReason =
  | 'PROPERTY_UNAVAILABLE'
  | 'DATE_REMOVED'
  // SPEC-008 BR-008-06: reminder e-mails were turned off in the notification preferences
  | 'REMINDER_EMAILS_OFF';

/**
 * The API's `ReminderResponseDto` (SPEC-007). Since the AR-28 contract it carries no legacy
 * `channel`, `scheduledAt` or `status`: delivery is by e-mail (DL-007-05) and `sendAt` and `state`
 * replaced them.
 */
export interface Reminder {
  _id: string;
  auctionCode: string;
  /** Which date of the property it is for ("2º Leilão"); null for a fixed-time reminder that predates rounds. */
  roundLabel: string | null;
  /** That date, an ISO instant; null with `roundLabel`. */
  dateAt: string | null;
  /** Minutes before `dateAt`; null with `roundLabel`. */
  leadMinutes: number | null;
  /** `dateAt` minus the lead time, an ISO instant. */
  sendAt: string;
  state: ReminderState;
  cancelReason: ReminderCancelReason | null;
  sentAt: string | null;
  description: string | null;
  createdAt: string;
  auction: {
    _id: string;
    code: string;
    title: string | null;
    city: string | null;
    state: string | null;
    detailsUrl: string | null;
  };
}

/** BR-007-13 to BR-007-15: a date of the property (its round label) and how long before to send. */
export interface CreateReminderData {
  auctionCode: string;
  roundLabel: string;
  leadMinutes: number;
  description?: string;
}

/** BR-007-20: only the lead time (and the note) of a scheduled reminder change; its date does not. */
export interface UpdateReminderData {
  leadMinutes?: number;
  description?: string;
}

/** BR-007-17: still to be sent. The sidebar count and the "Agendados" tab read this. */
export function isUpcoming(reminder: Pick<Reminder, 'state'>): boolean {
  return reminder.state === 'SCHEDULED' || reminder.state === 'SENDING';
}

interface RemindersContextType {
  reminders: Reminder[];
  loading: boolean;
  /** The last load failed: `reminders` may be missing items (or stale), never a complete list. */
  loadFailed: boolean;
  /**
   * The mutations reject with an `ApiError` when the API answers with an error (AR-38) and
   * resolve to null / false only when nothing was done (no token, an account change, a 401
   * that sent the user to /login).
   */
  createReminder: (data: CreateReminderData) => Promise<Reminder | null>;
  updateReminder: (id: string, data: UpdateReminderData) => Promise<Reminder | null>;
  deleteReminder: (id: string) => Promise<boolean>;
  refreshReminders: () => Promise<void>;
  /** SC-02: tells a page when the account changed; the id is never rendered, sent or logged. */
  accountKey: string | null;
}

const RemindersContext = createContext<RemindersContextType | undefined>(undefined);

export function RemindersProvider({ children }: { children: ReactNode }) {
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const router = useRouter();
  // SC-02: "signed in" is the user AuthContext loaded; the session cookie is not readable here
  const { user } = useAuth();

  // #42: only the latest load (or clear) may write, so a slow response for a previous user
  // cannot overwrite the current one's reminders
  const latestRequest = useRef(0);
  // #42: bumped on every account change (sign-out, another user). A mutation started under an
  // older generation must not touch state: its response belongs to the previous account.
  const accountGeneration = useRef(0);

  const loadReminders = useCallback(async () => {
    const request = ++latestRequest.current;
    const isLatest = () => request === latestRequest.current;
    try {
      setLoading(true);
      setLoadFailed(false);
      // AR-35: the endpoint is paginated; the sidebar count and the "has a reminder" check need
      // them all, so they are read page by page
      const items = await fetchAllPages<Reminder>('/api/reminders', isLatest);
      // fetchAllPages rejects instead of returning part of the list, so `items` is complete
      if (isLatest()) setReminders(items);
    } catch (error) {
      if (!isLatest()) return;
      if (
        (error instanceof ApiError && error.status === 401) ||
        isEmailVerificationRequired(error)
      ) {
        // signed out, or BR-001-04: an unconfirmed account has no reminders to list (the shell
        // banner says why); neither is a load failure
        setReminders([]);
      } else {
        setLoadFailed(true);
        reportClientError(error, { where: 'RemindersContext.load' });
      }
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, []);

  const clearReminders = useCallback(() => {
    latestRequest.current++;
    accountGeneration.current++;
    setReminders([]);
    setLoadFailed(false);
    setLoading(false);
  }, []);

  // #42: fetch once a user is signed in, reload on a change of user, clear on sign-out, so
  // the AppShell's Lembretes count matches the page
  useReloadOnUserChange(loadReminders, clearReminders);

  const createReminder = async (data: CreateReminderData): Promise<Reminder | null> => {
    if (!user) {
      router.push('/login');
      return null;
    }
    const generation = accountGeneration.current;
    const sameAccount = () => generation === accountGeneration.current;

    try {
      const response = await apiFetch('/api/reminders', { method: 'POST', json: data });

      // #42: started by an account that has since signed out — its response is not this one's
      if (!sameAccount()) return null;

      if (response.ok) {
        const newReminder = await response.json();
        if (!sameAccount()) return null;
        setReminders((prev) => [...prev, newReminder]);
        return newReminder;
      } else if (response.status === 401) {
        // the session ended (apiFetch told the app)
        router.push('/login');
      } else {
        // AR-39: the caller turns the code into text (REMINDER_DUPLICATE, REMINDER_DATE_IN_PAST...)
        throw await readApiError(response);
      }
    } catch (error) {
      reportClientError(error, { where: 'RemindersContext.createReminder' });
      throw error;
    }

    return null;
  };

  const updateReminder = async (id: string, data: UpdateReminderData): Promise<Reminder | null> => {
    if (!user) {
      router.push('/login');
      return null;
    }
    const generation = accountGeneration.current;
    const sameAccount = () => generation === accountGeneration.current;

    try {
      const response = await apiFetch(`/api/reminders/${id}`, { method: 'PATCH', json: data });

      // #42: started by an account that has since signed out — its response is not this one's
      if (!sameAccount()) return null;

      if (response.ok) {
        const updatedReminder = await response.json();
        if (!sameAccount()) return null;
        setReminders((prev) => prev.map((r) => (r._id === id ? updatedReminder : r)));
        return updatedReminder;
      } else if (response.status === 401) {
        // the session ended (apiFetch told the app)
        router.push('/login');
      } else {
        throw await readApiError(response);
      }
    } catch (error) {
      reportClientError(error, { where: 'RemindersContext.updateReminder' });
      throw error;
    }

    return null;
  };

  const deleteReminder = async (id: string): Promise<boolean> => {
    if (!user) {
      router.push('/login');
      return false;
    }
    const generation = accountGeneration.current;
    const sameAccount = () => generation === accountGeneration.current;

    try {
      const response = await apiFetch(`/api/reminders/${id}`, { method: 'DELETE' });

      // #42: started by an account that has since signed out — its response is not this one's
      if (!sameAccount()) return false;

      if (response.ok || response.status === 204) {
        setReminders((prev) => prev.filter((r) => r._id !== id));
        return true;
      } else if (response.status === 401) {
        // the session ended (apiFetch told the app)
        router.push('/login');
      } else {
        throw await readApiError(response);
      }
    } catch (error) {
      reportClientError(error, { where: 'RemindersContext.deleteReminder' });
      throw error;
    }

    return false;
  };

  const refreshReminders = async () => {
    setLoading(true);
    await loadReminders();
  };

  return (
    <RemindersContext.Provider
      value={{
        reminders,
        loading,
        loadFailed,
        createReminder,
        updateReminder,
        deleteReminder,
        refreshReminders,
        accountKey: user?._id ?? null,
      }}
    >
      {children}
    </RemindersContext.Provider>
  );
}

export function useReminders() {
  const context = useContext(RemindersContext);
  if (context === undefined) {
    throw new Error('useReminders must be used within a RemindersProvider');
  }
  return context;
}
