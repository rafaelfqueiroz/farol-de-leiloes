'use client';

import { useTranslations } from 'next-intl';
import StatusBadge from '@/app/components/patterns/StatusBadge';
import type { DataAccess, RequestStatus } from './support-api';

// SPEC-009 BR-009-09 (DS-10): the status of a request and the permission, each as text on its own
// tone with a dot (hollow for a closed one), the same on the requester's and the admin's screens.
export function RequestStatusBadge({ status }: { status: RequestStatus }) {
  const t = useTranslations('support.status');
  return status === 'open' ? (
    <StatusBadge status="info" label={t('open')} />
  ) : (
    <StatusBadge status="cancelled" label={t('closed')} />
  );
}

export function DataAccessBadge({ access }: { access: DataAccess }) {
  const t = useTranslations('support.dataAccess');
  if (access === 'withdrawn') return <StatusBadge status="warning" label={t('withdrawn')} />;
  return access === 'allowed' ? (
    <StatusBadge status="onTime" label={t('allowed')} />
  ) : (
    <StatusBadge status="neutral" label={t('not_given')} />
  );
}
