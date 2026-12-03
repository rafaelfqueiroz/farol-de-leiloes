'use client';

import { Suspense, useCallback, useEffect, useId, useState, type ReactElement } from 'react';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { safeNextPath } from '@/lib/safe-redirect';

/** What the visitor was about to do; the text says where they come back to (frames, SPEC-005). */
export type AccountPromptContext = 'search' | 'property' | 'matricula' | 'favorite' | 'reminder';

export interface AccountPromptProps {
  open: boolean;
  context: AccountPromptContext;
  onClose: () => void;
}

/** `?next=` for the sign-in and sign-up links, or '' when the current address is not a safe one. */
function nextQuery(pathname: string, search: string): string {
  const next = safeNextPath(search === '' ? pathname : `${pathname}?${search}`);
  return next === null ? '' : `?next=${encodeURIComponent(next)}`;
}

function AccountPromptDialog({ open, context, onClose }: AccountPromptProps) {
  const t = useTranslations('accountPrompt');
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const titleId = useId();
  const textId = useId();
  const query = nextQuery(pathname, search);
  // Following "Entrar" or "Criar conta" changes the page, and a prompt held above the pages (the
  // favourites provider's) must not stay open on the sign-in screen with that screen as its `next`.
  const [openedOn] = useState(pathname);
  useEffect(() => {
    if (pathname !== openedOn) onClose();
  }, [pathname, openedOn, onClose]);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      aria-labelledby={titleId}
      aria-describedby={textId}
      maxWidth="xs"
      fullWidth
    >
      <DialogTitle id={titleId} variant="h4" component="h2">
        {t('title')}
      </DialogTitle>
      <DialogContent>
        <DialogContentText id={textId}>{t(context)}</DialogContentText>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2, flexWrap: 'wrap', gap: 1 }}>
        <Button component={Link} href={`/login${query}`} variant="contained">
          {t('signIn')}
        </Button>
        <Button component={Link} href={`/register${query}`} variant="outlined">
          {t('register')}
        </Button>
        <Button variant="text" onClick={onClose}>
          {t('later')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/**
 * SPEC-005 BR-005-02 / BR-005-03 (frames "Convite de conta"): what a visitor sees when they use an
 * action that needs an account. "Entrar" and "Criar conta" carry the current path and query as
 * `next`, so signing in or up brings them back to the same page with the same filters; "Agora não"
 * (and Esc, and the scrim) closes it. Nothing is saved for a visitor. The address is read only
 * while the dialog is open, inside its own `Suspense`, so a page that merely holds the prompt is
 * not made client-rendered by `useSearchParams`.
 */
export default function AccountPrompt(props: AccountPromptProps) {
  if (!props.open) return null;
  return (
    <Suspense fallback={null}>
      <AccountPromptDialog {...props} />
    </Suspense>
  );
}

/**
 * Holds the prompt's state: `show(context)` opens it, and `prompt` is the element to render once
 * in the component that calls the hook.
 */
export function useAccountPrompt(): {
  show: (context: AccountPromptContext) => void;
  prompt: ReactElement;
} {
  const [context, setContext] = useState<AccountPromptContext | null>(null);
  const show = useCallback((next: AccountPromptContext) => setContext(next), []);
  const close = useCallback(() => setContext(null), []);
  return {
    show,
    // while closed nothing is rendered, so the context given then is never shown
    prompt: (
      <AccountPrompt open={context !== null} context={context ?? 'favorite'} onClose={close} />
    ),
  };
}
