import type { Metadata } from 'next';
import UnsubscribePage from '@/app/components/unsubscribe/UnsubscribePage';

// SPEC-008 BR-008-12: the page of a link belongs to whoever holds the e-mail: never indexed, and it
// sends no referrer (also as a header, next.config.ts).
export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default function Page() {
  return <UnsubscribePage />;
}
