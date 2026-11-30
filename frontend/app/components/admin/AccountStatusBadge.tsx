'use client';

import { useTranslations } from 'next-intl';
import StatusBadge from '@/app/components/patterns/StatusBadge';
import type { AccountStatus } from './accounts-api';

const TONES = { active: 'onTime', deactivated: 'late', closed: 'cancelled' } as const;

/** DS-10: the account's status in words, on its tone, with a dot (hollow for a closed one). */
export default function AccountStatusBadge({ status }: { status: AccountStatus }) {
  const t = useTranslations('adminAccounts.status');
  return <StatusBadge status={TONES[status]} label={t(status)} />;
}
