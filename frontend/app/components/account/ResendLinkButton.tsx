'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import BusyButton, { type BusyButtonProps } from '@/app/components/patterns/BusyButton';
import { MAX_WAIT_SECONDS, useResendWait } from '@/app/contexts/ResendVerificationContext';
import { formatCountdown } from '@/lib/numbers';

export interface ResendLinkButtonProps extends Omit<
  BusyButtonProps,
  'busy' | 'waiting' | 'reserve' | 'children' | 'onFocus' | 'onBlur'
> {
  /** The screen's own words for the action, from the catalogue. */
  label: string;
}

/**
 * The "Reenviar" button of every screen that offers a new confirmation link (BR-001-06): busy while
 * a request runs, then off with "Reenviar em 1:42" counting down, the same on all of them. It has
 * one width in every state: room is kept for its label, the busy one and the longest countdown.
 */
export default function ResendLinkButton({ label, ...button }: ResendLinkButtonProps) {
  const t = useTranslations('account.resend');
  const { busy, wait } = useResendWait();
  const countdown = (seconds: number) => t('wait', { time: formatCountdown(seconds) });

  // DS-21: a screen reader reads the name of the focused button each time it changes, so while the
  // button has focus its name stays what it was when the two met.
  const [focused, setFocused] = useState(false);
  const [heard, setHeard] = useState<{ id: number; seconds: number } | null>(null);
  if (focused && wait && heard?.id !== wait.id) {
    setHeard({ id: wait.id, seconds: wait.secondsLeft });
  }
  if (!focused && heard) setHeard(null);

  return (
    <BusyButton
      {...button}
      busy={busy}
      waiting={wait !== null}
      reserve={[label, countdown(MAX_WAIT_SECONDS)]}
      aria-label={wait && heard?.id === wait.id ? countdown(heard.seconds) : undefined}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    >
      {wait ? countdown(wait.secondsLeft) : label}
    </BusyButton>
  );
}
