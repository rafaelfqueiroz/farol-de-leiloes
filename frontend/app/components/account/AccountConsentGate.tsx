'use client';

import { usePathname } from 'next/navigation';
import { useAuth } from '@/app/contexts/AuthContext';
import { LEGAL_PATHS, PRIVACY_PAGE_PATH } from '@/lib/legal';
import { UNSUBSCRIBE_PAGE } from '@/lib/unsubscribe';
import TermsReacceptanceDialog from './TermsReacceptanceDialog';

/** Where the dialog never covers the page: reading the documents, the rights page, the closed screen. */
const PAGES_WITHOUT_DIALOGS: readonly string[] = [
  LEGAL_PATHS.terms,
  LEGAL_PATHS.privacy,
  PRIVACY_PAGE_PATH,
  '/conta-encerrada',
  // SPEC-008 BR-008-12: stopping the e-mails never waits for the new terms
  UNSUBSCRIBE_PAGE,
];

/**
 * SPEC-010 BR-010-05: the one place the re-acceptance dialog is decided, mounted once in the root
 * layout, so no page knows about it. The documents themselves and the rights page stay readable
 * under a pending version (the API exempts them too, DL-010-03), so the dialog steps aside there.
 * UX only: the API refuses account features itself (AR-51).
 */
export default function AccountConsentGate() {
  const { user, loading } = useAuth();
  const pathname = usePathname();

  if (loading || !user) return null;
  if (pathname !== null && PAGES_WITHOUT_DIALOGS.includes(pathname)) return null;
  return user.termsAcceptanceRequired === true ? <TermsReacceptanceDialog /> : null;
}
