import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import SupportPage from '@/app/components/support/SupportPage';

// SPEC-009 BR-009-01, BR-009-03 (point 1 of the frames approved on #9): the support page is PUBLIC,
// in the `(shell)` group: a visitor gets the guest top bar, a signed-in account the full shell. The
// form and the requests depend on the account; the API checks every request (AR-51).
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('support.meta');
  return { title: t('title'), description: t('description') };
}

export default function Page() {
  return <SupportPage />;
}
