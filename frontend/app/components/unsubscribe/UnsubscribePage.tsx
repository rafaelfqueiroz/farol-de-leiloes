'use client';

import CheckOutlined from '@mui/icons-material/CheckOutlined';
import ErrorOutlineOutlined from '@mui/icons-material/ErrorOutlineOutlined';
import InfoOutlined from '@mui/icons-material/InfoOutlined';
import LinkOffOutlined from '@mui/icons-material/LinkOffOutlined';
import MailOutlined from '@mui/icons-material/MailOutlined';
import RefreshOutlined from '@mui/icons-material/RefreshOutlined';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import MuiLink from '@mui/material/Link';
import Typography from '@mui/material/Typography';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import BusyButton from '@/app/components/patterns/BusyButton';
import InlineAlert from '@/app/components/patterns/InlineAlert';
import { LoadingScreen, ResultScreen } from '@/app/components/patterns/PublicScreens';
import { ApiError } from '@/lib/api-error';
import { reportClientError } from '@/lib/report-client-error';
import { isUsableToken } from '@/lib/unsubscribe';
import {
  confirmUnsubscribe,
  readState,
  undoUnsubscribe,
  type UnsubscribeKind,
} from './unsubscribe-api';

/** Where "all the preferences" are; signed out, the sign-in comes first and returns here. */
const PREFERENCES_PAGE = '/profile/notifications';

/**
 * `ask`: nothing pressed yet (choice 13 A). `off`: this link turned it off and can give it back,
 * just now or on an earlier visit or click (BR-008-37). `restored`: given back. `already`: off with
 * nothing of this link to give back.
 */
type View =
  | { name: 'loading' }
  | { name: 'invalid' }
  | { name: 'openFailed'; code?: string }
  | { name: 'ask' | 'off' | 'restored' | 'already'; kind: UnsubscribeKind };

/** A link the API says is not good, one answer for every such case (SC-05). */
const isBadLink = (error: unknown) =>
  error instanceof ApiError &&
  (error.code === 'UNSUBSCRIBE_LINK_INVALID' || error.code === 'VALIDATION_FAILED');

function nowrap(chunks: ReactNode) {
  return (
    <Box component="span" sx={{ whiteSpace: 'nowrap' }}>
      {chunks}
    </Box>
  );
}

/** The frames' text link under the button. */
function PreferencesLink() {
  const t = useTranslations('unsubscribe');
  return (
    <Box sx={{ textAlign: 'center' }}>
      <MuiLink
        component={Link}
        href={PREFERENCES_PAGE}
        underline="always"
        variant="body2"
        sx={{ display: 'inline-block', py: 1.5, fontWeight: 500 }}
      >
        {t('preferences')}
      </MuiLink>
    </Box>
  );
}

/** Frames F5a and F5b: what the click stops and what it leaves, above the button. */
function WhatStops({ kind }: { kind: UnsubscribeKind }) {
  const t = useTranslations('unsubscribe');
  const tEvents = useTranslations('notifications.preferences.events');
  return (
    <>
      {kind === 'digest' ? (
        <Box
          sx={{ textAlign: 'left', borderRadius: 1, bgcolor: 'background.muted', px: 2, py: 1.5 }}
        >
          <Box
            component="ul"
            sx={{ m: 0, pl: 2.5, display: 'flex', flexDirection: 'column', gap: 1 }}
          >
            {(['SAVED_FILTER_NEW_PROPERTIES', 'FOLLOWED_PROPERTY_CHANGE'] as const).map((event) => (
              <Typography key={event} component="li" variant="h6">
                {tEvents(`${event}.label`)}
              </Typography>
            ))}
          </Box>
        </Box>
      ) : (
        // the board's soft blue: the alert's own info background is grey
        <Box sx={{ textAlign: 'left', '& .MuiAlert-root': { bgcolor: 'info.soft' } }}>
          <InlineAlert severity="info" role="note">
            <Typography variant="body2">{t('reminder.scheduled')}</Typography>
          </InlineAlert>
        </Box>
      )}
      <Typography variant="body2" sx={{ color: 'text.secondary' }}>
        {t(`${kind}.askNote`)}
      </Typography>
    </>
  );
}

function UnsubscribeLink({ token }: { token: string }) {
  const t = useTranslations('unsubscribe');
  const tCommon = useTranslations('common');
  const tErrors = useTranslations('errors');
  const tError = useTranslations('patterns.errorState');
  const tPreferences = useTranslations('notifications.preferences');
  const tReminders = useTranslations('reminders.dialog.emailsOff');
  const usable = isUsableToken(token);
  const [view, setView] = useState<View>(usable ? { name: 'loading' } : { name: 'invalid' });
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const pressed = useRef(false);

  useEffect(() => {
    if (!usable) return;
    let cancelled = false;
    readState(token).then(
      ({ kind, off, undoable }) => {
        if (cancelled) return;
        const whenOff = undoable ? 'off' : 'already';
        setView({ name: off ? whenOff : 'ask', kind });
      },
      (error: unknown) => {
        if (cancelled) return;
        if (isBadLink(error)) return setView({ name: 'invalid' });
        reportClientError(error, { where: 'UnsubscribePage.status' });
        setView({
          name: 'openFailed',
          ...(error instanceof ApiError ? { code: error.code } : {}),
        });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [token, usable, attempt]);

  /** One click's call: held until it answers; a failure says why and keeps the button. */
  const press = async (where: string, call: () => Promise<View>) => {
    if (pressed.current) return;
    pressed.current = true;
    setBusy(true);
    setFailure(null);
    try {
      setView(await call());
    } catch (error: unknown) {
      if (isBadLink(error)) setView({ name: 'invalid' });
      else if (error instanceof ApiError && error.code === 'TOO_MANY_REQUESTS') {
        setFailure(tErrors('TOO_MANY_REQUESTS'));
      } else {
        reportClientError(error, { where });
        setFailure(tPreferences('saveFailed'));
      }
    } finally {
      pressed.current = false;
      setBusy(false);
    }
  };

  const confirm = () =>
    press('UnsubscribePage.confirm', async () => {
      const { kind, undoable } = await confirmUnsubscribe(token);
      return { name: undoable ? 'off' : 'already', kind };
    });
  const undo = () =>
    press('UnsubscribePage.undo', async () => {
      const { kind, off } = await undoUnsubscribe(token);
      return { name: off ? 'already' : 'restored', kind };
    });

  if (view.name === 'loading') return <LoadingScreen title={tCommon('loading')} />;

  const failureAlert = failure ? (
    <Box sx={{ textAlign: 'left' }}>
      <InlineAlert severity="error" role="alert">
        {failure}
      </InlineAlert>
    </Box>
  ) : null;

  const screen = (() => {
    switch (view.name) {
      case 'invalid':
        return {
          tone: 'error' as const,
          icon: LinkOffOutlined,
          title: t('invalidTitle'),
          description: t('invalidText'),
          children: (
            <Button component={Link} href={PREFERENCES_PAGE} variant="contained" fullWidth>
              {tCommon('signIn')}
            </Button>
          ),
        };
      case 'openFailed':
        return {
          tone: 'error' as const,
          icon: ErrorOutlineOutlined,
          title: t('openFailedTitle'),
          description: t('openFailedText'),
          children: (
            <>
              <Button
                variant="outlined"
                fullWidth
                startIcon={<RefreshOutlined />}
                onClick={() => {
                  setView({ name: 'loading' });
                  setAttempt((current) => current + 1);
                }}
              >
                {tCommon('tryAgain')}
              </Button>
              {view.code ? (
                <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                  {tError('code', { code: view.code })}
                </Typography>
              ) : null}
            </>
          ),
        };
      case 'ask':
        return {
          tone: 'info' as const,
          icon: MailOutlined,
          title: t.rich(`${view.kind}.askTitle`, { nowrap }),
          description: t(`${view.kind}.askText`),
          children: (
            <>
              <WhatStops kind={view.kind} />
              {failureAlert}
              <BusyButton
                variant="contained"
                fullWidth
                busy={busy}
                busyLabel={t('confirming')}
                onClick={() => void confirm()}
              >
                {t(`${view.kind}.confirm`)}
              </BusyButton>
              <PreferencesLink />
            </>
          ),
        };
      case 'off':
        return {
          tone: 'success' as const,
          icon: CheckOutlined,
          title: t.rich(`${view.kind}.offTitle`, { nowrap }),
          description: t(`${view.kind}.offText`),
          children: (
            <>
              {failureAlert}
              <BusyButton
                variant="outlined"
                fullWidth
                busy={busy}
                busyLabel={tReminders('turningOn')}
                onClick={() => void undo()}
              >
                {t(`${view.kind}.undo`)}
              </BusyButton>
              <PreferencesLink />
            </>
          ),
        };
      case 'restored':
        return {
          tone: 'success' as const,
          icon: CheckOutlined,
          title: t.rich(`${view.kind}.restoredTitle`, { nowrap }),
          description: t(`${view.kind}.restoredText`),
          children: <PreferencesLink />,
        };
      case 'already':
        return {
          tone: 'info' as const,
          icon: InfoOutlined,
          title: t.rich(`${view.kind}.alreadyTitle`, { nowrap }),
          description: t(`${view.kind}.alreadyText`),
          children: (
            <Button component={Link} href={PREFERENCES_PAGE} variant="outlined" fullWidth>
              {t('preferences')}
            </Button>
          ),
        };
    }
  })();

  // after "Tentar novamente" the loading screen stood in between: the new title takes the focus
  return (
    <ResultScreen
      {...screen}
      focusKey={view.name}
      focusTitle
      focusOnArrival={attempt > 0}
      brand
      footer
    />
  );
}

const onHashChange = (notify: () => void) => {
  window.addEventListener('hashchange', notify);
  return () => window.removeEventListener('hashchange', notify);
};

/**
 * SPEC-008 BR-008-37 (frames F5a-F5d with the texts of 24/12, choice 13 A): the page a link of an
 * optional e-mail opens. It changes nothing until its button is pressed, and shows no name, address
 * or count. The token is read from the fragment, which only the browser has.
 */
export default function UnsubscribePage() {
  const hash = useSyncExternalStore(
    onHashChange,
    () => window.location.hash,
    () => null,
  );
  const tCommon = useTranslations('common');
  if (hash === null) return <LoadingScreen title={tCommon('loading')} />;
  // another link opened in this tab starts clean
  const token = hash.slice(1);
  return <UnsubscribeLink key={token} token={token} />;
}
