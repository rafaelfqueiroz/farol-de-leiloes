'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiJson } from '@/lib/api-client';
import { reportClientError } from '@/lib/report-client-error';
import { contactSchema, SUPPORT_API } from './support-api';

export type SupportEmail =
  { name: 'loading' } | { name: 'failed' } | { name: 'ready'; email: string };

/**
 * SPEC-009 BR-009-03: the support team's address, read from the API (its `SUPPORT_EMAIL` setting)
 * and never written in the frontend. `retry` reads it again after a failure. With `enabled` false
 * nothing is read (a screen that does not need it yet).
 */
export function useSupportEmail(enabled = true): { state: SupportEmail; retry: () => void } {
  const [state, setState] = useState<SupportEmail>({ name: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    apiJson<unknown>(SUPPORT_API.contact)
      .then((body) => {
        const { email } = contactSchema.parse(body);
        if (!cancelled) setState({ name: 'ready', email });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        reportClientError(error, { where: 'support contact' });
        setState({ name: 'failed' });
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, attempt]);

  const retry = useCallback(() => {
    setState({ name: 'loading' });
    setAttempt((current) => current + 1);
  }, []);

  return { state, retry };
}
