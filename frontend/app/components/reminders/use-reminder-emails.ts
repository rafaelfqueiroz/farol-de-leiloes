'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  isEmailOn,
  isSaveFault,
  isTooManyChanges,
  readPreferences,
  saveEmailPreference,
} from '@/app/components/notifications/notifications-api';
import { currentAuthGeneration } from '@/lib/api-client';
import { reportClientError } from '@/lib/report-client-error';

const EVENT = 'PROPERTY_DATE_REMINDER';

/**
 * `unknown`: not read yet, the form is as with e-mails on. `turnedOn`: turned on from this form, to
 * be said once (frame F4d, state 8).
 */
export type ReminderEmails = 'unknown' | 'on' | 'off' | 'turningOn' | 'turnedOn';

/** Why turning them on failed (frame F4d, state 9). */
export type TurnOnFailure = 'failed' | 'tooMany';

/**
 * SPEC-008 BR-008-06 (frame F4c, choice 12 A): the account's reminder e-mails as the reminder form
 * and the reminders list need them, read on opening and again when `version` changes. When they
 * cannot be read they count as on: the API refuses the create anyway (REMINDER_EMAILS_OFF).
 */
export function useReminderEmails(version = 0) {
  const [emails, setEmails] = useState<ReminderEmails>('unknown');
  const [failure, setFailure] = useState<TurnOnFailure | null>(null);
  const [refusals, setRefusals] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const settle = (read: 'on' | 'off') => {
      if (cancelled) return;
      // on the first read a refused create (markOff) may have answered first; a later read is of a
      // newer moment, and only a turning on under way outranks it
      setEmails((current) =>
        current === 'unknown' || (version > 0 && current !== 'turningOn') ? read : current,
      );
    };
    readPreferences().then(
      (preferences) => {
        const reminders = preferences.find((preference) => preference.eventType === EVENT);
        settle(reminders && !isEmailOn(reminders) ? 'off' : 'on');
      },
      (error: unknown) => {
        reportClientError(error, { where: 'useReminderEmails.read' });
        // a later read that fails says nothing new: what was read before stands
        if (!cancelled) setEmails((current) => (current === 'unknown' ? 'on' : current));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [version]);

  /**
   * The API refused a create because they are off (turned off since the form opened). Counted,
   * because the read may have answered off already, and the refusal is news all the same.
   */
  const markOff = useCallback(() => {
    setEmails('off');
    setRefusals((current) => current + 1);
  }, []);

  const turnOn = async () => {
    if (emails !== 'off') return;
    setEmails('turningOn');
    setFailure(null);
    // SC-02, BR-001-18: noted before the save. An answer that lands after the session changed
    // belongs to an older one: it is not said, and the button is there again.
    const generation = currentAuthGeneration();
    try {
      await saveEmailPreference(EVENT, true);
      setEmails(currentAuthGeneration() === generation ? 'turnedOn' : 'off');
    } catch (error: unknown) {
      setEmails('off');
      if (currentAuthGeneration() !== generation) return;
      if (isTooManyChanges(error)) setFailure('tooMany');
      else {
        if (isSaveFault(error)) reportClientError(error, { where: 'useReminderEmails.turnOn' });
        setFailure('failed');
      }
    }
  };

  return { emails, failure, refusals, markOff, turnOn };
}
