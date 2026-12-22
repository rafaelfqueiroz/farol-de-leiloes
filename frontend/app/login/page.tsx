'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  Stack,
  TextField,
  Button,
  Typography,
  Alert,
  Link as MuiLink,
  Divider,
} from '@mui/material';
import Link from 'next/link';
import { useAuth } from '../contexts/AuthContext';
import { AuthFormPage } from '@/app/components/patterns/PublicScreens';
import DeactivatedAccountAlert from '@/app/components/account/DeactivatedAccountAlert';
import GoogleSignInButton from '@/app/components/account/GoogleSignInButton';
import { ApiError, useApiErrorMessage } from '@/lib/api-error';
import { safeNextPath, withNext } from '@/lib/safe-redirect';

export default function LoginPage() {
  const router = useRouter();
  const { login, loading: authLoading } = useAuth();
  const t = useTranslations('login');
  const tCommon = useTranslations('common');
  const apiErrorMessage = useApiErrorMessage();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  // SPEC-009 BR-009-20: a deactivated account has its own notice, with where to write
  const [deactivated, setDeactivated] = useState(false);
  const [loading, setLoading] = useState(false);
  // where to go after signing in (`?next=/plans` from "Entrar para assinar"); a same-site path only
  const [next, setNext] = useState<string | null>(null);
  const alertRef = useRef<HTMLDivElement>(null);

  // Frame 2: when a refusal appears, focus moves to its alert so it is read at once
  useEffect(() => {
    if (error || deactivated) alertRef.current?.focus();
  }, [error, deactivated]);

  // The Google callback sends a refusal back as /login?error=<CODE> (BR-001-08); show its message.
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const code = query.get('error');
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the query string is an external system, readable only after mount
    if (code === 'ACCOUNT_DEACTIVATED') setDeactivated(true);
    else if (code) setError(apiErrorMessage(new ApiError(code)));
    setNext(safeNextPath(query.get('next')));
  }, [apiErrorMessage]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // BR-001-18: no sign-in while the first session lookup is pending (Enter in a field included)
    if (authLoading) return;
    setError('');
    setDeactivated(false);
    setLoading(true);

    try {
      await login(email, password);
      router.push(next ?? '/');
    } catch (err: unknown) {
      if (err instanceof ApiError && err.code === 'ACCOUNT_DEACTIVATED') {
        // the address stays, the password goes (frame)
        setPassword('');
        setDeactivated(true);
      } else {
        setError(apiErrorMessage(err));
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthFormPage title={t('title')} summary={t('subtitle')}>
      {deactivated && <DeactivatedAccountAlert ref={alertRef} />}
      {error && (
        <Alert severity="error" ref={alertRef} tabIndex={-1}>
          {error}
        </Alert>
      )}

      <Stack component="form" spacing={2} useFlexGap onSubmit={handleSubmit}>
        <TextField
          fullWidth
          label={t('email')}
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          autoComplete="email"
        />

        <TextField
          fullWidth
          label={t('password')}
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          autoComplete="current-password"
        />

        {/* #199: the SPEC-009 sign-in frame draws the link under the password field */}
        <MuiLink
          component={Link}
          href="/reset-password"
          variant="subtitle2"
          sx={{
            alignSelf: 'flex-start',
            display: 'inline-flex',
            alignItems: 'center',
            // DS-16: a 44px target. The margins cancel the Stack's gap above it and most of the one
            // below, so the text keeps the frame's rhythm (12px under the field, 16px above the
            // button) and the target overlaps neither
            minHeight: 44,
            mt: -2,
            mb: -1.5,
          }}
        >
          {t('forgotPassword')}
        </MuiLink>

        <Button
          fullWidth
          size="large"
          variant="contained"
          type="submit"
          disabled={loading || authLoading}
        >
          {loading ? t('submitting') : tCommon('signIn')}
        </Button>
      </Stack>

      <Divider>
        <Typography variant="caption" sx={{ color: 'text.secondary' }}>
          {t('or')}
        </Typography>
      </Divider>

      <GoogleSignInButton next={next} />

      <Typography variant="body2" sx={{ color: 'text.secondary', textAlign: 'center' }}>
        {t.rich('noAccount', {
          link: (chunks) => (
            <MuiLink component={Link} href={withNext('/register', next)} variant="subtitle2">
              {chunks}
            </MuiLink>
          ),
        })}
      </Typography>
    </AuthFormPage>
  );
}
