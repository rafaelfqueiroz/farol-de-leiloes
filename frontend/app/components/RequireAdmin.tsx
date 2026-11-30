'use client';

import LockOutlined from '@mui/icons-material/LockOutlined';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import EmptyState from '@/app/components/patterns/EmptyState';
import PageShell from '@/app/components/patterns/PageShell';
import { shellContentMinHeight } from '@/app/components/patterns/shell-content';
import { useAuth } from '@/app/contexts/AuthContext';

/**
 * The access-denied screen of the admin pages: also what a page shows when the API refuses it with
 * FORBIDDEN although the session said admin (the capability was revoked since).
 */
export function AdminAccessDenied() {
  const t = useTranslations('requireAdmin');

  return (
    // DS-15: a full-page state has no PageHeader, so its title is the page's h1
    <PageShell width="reading">
      <EmptyState
        icon={LockOutlined}
        title={t('title')}
        description={t('text')}
        titleComponent="h1"
        actions={
          <Button variant="contained" component={Link} href="/">
            {t('home')}
          </Button>
        }
      />
    </PageShell>
  );
}

/**
 * SPEC-002 BR-002-23 (frames of /admin, approved on #9): shows its children to an account with the
 * admin capability, and the access-denied screen to anyone else, before anything is read. UX only:
 * the API refuses a non-admin on every request (AR-51).
 */
export default function RequireAdmin({ children }: { children: ReactNode }) {
  const { loading, isAdmin } = useAuth();

  if (loading) {
    return (
      <Box
        sx={(theme) => ({
          ...shellContentMinHeight(theme),
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        })}
      >
        <CircularProgress />
      </Box>
    );
  }

  if (!isAdmin) return <AdminAccessDenied />;

  return <>{children}</>;
}
