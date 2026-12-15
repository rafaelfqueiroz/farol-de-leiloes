'use client';

import MuiLink from '@mui/material/Link';
import Link from 'next/link';
import type { ReactNode } from 'react';

/** Where the account chooses which notices it receives (SPEC-008 BR-008-02, `/profile/notifications`). */
export const NOTIFICATION_PREFERENCES_PATH = '/profile/notifications';

/**
 * The words "preferências de notificação" of a sentence, as the link to that page. A sentence stays
 * one ICU message (DS-20), with the phrase inside `<preferences>…</preferences>` for `t.rich`.
 */
export default function PreferencesLink({ children }: { children: ReactNode }) {
  return (
    <MuiLink component={Link} href={NOTIFICATION_PREFERENCES_PATH} underline="always">
      {children}
    </MuiLink>
  );
}
