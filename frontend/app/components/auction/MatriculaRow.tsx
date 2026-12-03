'use client';

import LockOutlined from '@mui/icons-material/LockOutlined';
import OpenInNew from '@mui/icons-material/OpenInNew';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import { visuallyHidden } from '@mui/utils';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { useAccountPrompt } from '@/app/components/account/AccountPrompt';
import { useAuth } from '@/app/contexts/AuthContext';
import { apiFetch, currentAuthGeneration } from '@/lib/api-client';
import { readApiError } from '@/lib/api-error';
import { safeHttpsUrl } from '@/lib/auction-view';
import { reportClientError } from '@/lib/report-client-error';
import InlineAlert from '../patterns/InlineAlert';
import DocumentRow from './DocumentRow';

export interface MatriculaRowProps {
  code: string;
  /** When the platform's copy was taken; null = not told. */
  retrievedAt: string | null;
}

type Failure = 'emailRequired' | 'rateLimited' | 'notFound' | 'blocked' | 'generic';

/** What the matrícula link was refused for, from the status and code the API answered with. */
async function failureOf(response: Response): Promise<'session' | Failure> {
  const error = await readApiError(response);
  if (response.status === 401) return 'session';
  if (response.status === 403 && error.code === 'EMAIL_VERIFICATION_REQUIRED') {
    return 'emailRequired';
  }
  if (response.status === 429) return 'rateLimited';
  if (response.status === 404) return 'notFound';
  return 'generic';
}

/**
 * The link of a 200 answer, or null when the body is not `{ url }` with an https address. A body
 * that does not parse is reported with a fixed message: a parser's own message quotes the text it
 * choked on, and this one names people (SC-15, SC-25).
 */
async function linkOf(response: Response): Promise<string | null> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    reportClientError(new Error('matricula-link answer was not JSON'), {
      where: 'MatriculaRow.open',
    });
    return null;
  }
  const url = typeof body === 'object' && body !== null ? Reflect.get(body, 'url') : undefined;
  // SC-17, SC-18: the backend signs with https only, so a plain http link is refused. The host is
  // not pinned: the private storage endpoint is not public configuration.
  return typeof url === 'string' ? safeHttpsUrl(url) : null;
}

/**
 * SPEC-005 BR-005-28 (D-65, DL-005-08), DS-17: the matrícula line of the Documents section. The
 * document names people (SC-25), so it is never a link in the page: the button asks the API for a
 * 60-second signed link when it is clicked (SC-18), and that link goes straight to a new tab.
 *
 * A popup blocker only lets a window open inside the click, so the blank tab is opened first and
 * pointed at the link once the API answers; it is closed on any failure. The link is a local of
 * the click: it is not put in state, storage, a log or the markup, and the page is cut from the
 * new tab (`opener = null`, the effect of `noopener`, which `window.open` could not combine with
 * keeping the handle). A visitor gets the account prompt and no request (BR-005-02, BR-005-03); the
 * API enforces the session and the confirmed e-mail (BR-001-04) whatever this screen shows.
 */
export default function MatriculaRow({ code, retrievedAt }: MatriculaRowProps) {
  const t = useTranslations('auctionDetail.documents');
  const tParts = useTranslations('auctionParts');
  const { user, loading } = useAuth();
  const { show: showAccountPrompt, prompt: accountPrompt } = useAccountPrompt();
  const [busy, setBusy] = useState(false);
  // SC-02, BR-001-18: the message is stored with the account it was for and shown only to that
  // account, so a sign-out or an account switch drops it without an effect
  const [shown, setShown] = useState<{ userId: string; failure: Failure } | null>(null);
  const failure = shown && user && shown.userId === user._id ? shown.failure : null;
  // the state is one render behind a quick second click; the ref is not
  const running = useRef(false);

  const open = async () => {
    // SC-02: "signed in" is the user AuthContext loaded; the session cookie is not readable here
    if (loading || running.current) return;
    if (!user) {
      showAccountPrompt('matricula');
      return;
    }
    running.current = true;
    setBusy(true);
    setShown(null);
    // inside the click, before any await: the only place a popup blocker lets a window open
    const tab = window.open('', '_blank');
    if (!tab) {
      setShown({ userId: user._id, failure: 'blocked' });
      running.current = false;
      setBusy(false);
      return;
    }
    // SC-02, BR-001-18: noted before the request; an answer that lands after the session changed
    // belongs to an older session and is not acted on
    const generation = currentAuthGeneration();
    let result: Failure | 'session' | null = null;
    let link: string | null = null;
    try {
      const response = await apiFetch(`/api/auctions/${encodeURIComponent(code)}/matricula-link`, {
        cache: 'no-store',
      });
      if (response.ok) {
        link = await linkOf(response);
        if (link === null) result = 'generic';
      } else {
        result = await failureOf(response);
      }
    } catch (error) {
      // a network failure: its message names no link and no body (SC-15)
      reportClientError(error, { where: 'MatriculaRow.open' });
      result = 'generic';
    }
    if (currentAuthGeneration() !== generation) {
      // the session changed while waiting: close the blank tab and say nothing (SC-02, BR-001-18)
      tab.close();
    } else if (result === null && link !== null) {
      if (!tab.closed) {
        tab.opener = null;
        tab.location.replace(link);
      }
    } else if (result !== null) {
      tab.close();
      if (result === 'session') showAccountPrompt('matricula');
      else setShown({ userId: user._id, failure: result });
    }
    running.current = false;
    setBusy(false);
  };

  const button = (
    <Button
      variant="outlined"
      aria-disabled={busy || undefined}
      aria-busy={busy || undefined}
      onClick={() => void open()}
      endIcon={user || loading ? <OpenInNew aria-hidden /> : <LockOutlined aria-hidden />}
      sx={{ flexShrink: 0 }}
    >
      {t('matriculaOpen')}{' '}
      {user ? (
        <Box component="span" sx={visuallyHidden}>
          {tParts('opensInNewTab')}
        </Box>
      ) : null}
    </Button>
  );

  return (
    <Box>
      <DocumentRow
        name={t('matricula')}
        retrievedAt={retrievedAt}
        hint={user || loading ? undefined : t('matriculaGuestHint')}
        action={button}
      />
      {failure ? (
        <InlineAlert severity={failure === 'emailRequired' ? 'warning' : 'error'} role="alert">
          {t(`matriculaErrors.${failure}`)}
        </InlineAlert>
      ) : null}
      {accountPrompt}
    </Box>
  );
}
