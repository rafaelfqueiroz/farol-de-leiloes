'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Box, CircularProgress } from '@mui/material';
import { useAuth } from '../contexts/AuthContext';
import { shellContentMinHeight } from '@/app/components/patterns/shell-content';
import { withNext } from '@/lib/safe-redirect';

interface RequireAuthenticationProps {
  children: React.ReactNode;
}

export default function RequireAuthentication({ children }: RequireAuthenticationProps) {
  const router = useRouter();
  const { loading, isAuthenticated, signedOutByChoice } = useAuth();

  useEffect(() => {
    if (!loading && !isAuthenticated) {
      // SPEC-008 #8: sign-in returns to the page asked for. The address is read here, in the
      // effect, which runs in the browser only: `useSearchParams` would put a Suspense boundary
      // around every signed-in page for a value this guard needs once. `withNext` keeps only a
      // same-site path (SC-10); anything else is the plain login. A person who chose to sign out
      // (the consent dialogs' "Sair da conta") gets the plain login too: whoever signs in next,
      // maybe someone else on this machine, is not sent to the page that was open.
      router.push(
        signedOutByChoice
          ? '/login'
          : withNext('/login', window.location.pathname + window.location.search),
      );
    }
  }, [loading, isAuthenticated, signedOutByChoice, router]);

  if (loading) {
    return (
      <Box
        sx={(theme) => ({
          // #42: fills the AppShell content area, not the whole viewport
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

  if (!isAuthenticated) {
    return (
      <Box
        sx={(theme) => ({
          // #42: fills the AppShell content area, not the whole viewport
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

  return <>{children}</>;
}
