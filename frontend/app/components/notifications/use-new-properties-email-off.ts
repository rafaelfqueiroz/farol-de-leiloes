'use client';

import { useEffect, useRef, useState } from 'react';
import { reportClientError } from '@/lib/report-client-error';
import { isEmailOn, readPreferences } from './notifications-api';

/** BR-008-13: the notice a saved filter's alerts send (one digest a day, by e-mail). */
const NEW_PROPERTIES = 'SAVED_FILTER_NEW_PROPERTIES';

/**
 * SPEC-008 frame "Filtros salvos", choice 6A: whether the account turned off the e-mail notice that
 * saved-filter alerts send, so the list can warn that nothing will be sent. The preferences are read
 * once for the whole list, and only once `needed` (some filter has alerts on): never per row, never
 * for a list with no alert. A read that fails (or an answer that does not list the notice) is
 * "not known": no warning, and the list is not held up (SC-15: nothing of the choices is logged).
 */
export function useNewPropertiesEmailOff(needed: boolean): boolean {
  const [off, setOff] = useState(false);
  const requested = useRef(false);

  useEffect(() => {
    if (!needed || requested.current) return;
    requested.current = true;
    readPreferences().then(
      (preferences) => {
        const preference = preferences.find((item) => item.eventType === NEW_PROPERTIES);
        setOff(preference !== undefined && !preference.locked && !isEmailOn(preference));
      },
      (error: unknown) => {
        reportClientError(error, { where: 'SavedFiltersView.newPropertiesEmail' });
      },
    );
  }, [needed]);

  return off;
}
