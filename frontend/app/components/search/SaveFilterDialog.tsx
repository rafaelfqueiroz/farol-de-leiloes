'use client';

import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import Box from '@mui/material/Box';
import MuiLink from '@mui/material/Link';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { useAccountPrompt } from '@/app/components/account/AccountPrompt';
import BusyButton from '@/app/components/patterns/BusyButton';
import InlineAlert from '@/app/components/patterns/InlineAlert';
import { useSavedFilters } from '@/app/contexts/SavedFiltersContext';
import { ApiError, useApiErrorMessage } from '@/lib/api-error';
import type { SearchState } from '@/lib/search-query';
import { alertsFailureOf, type AlertsFailure } from './saved-filter-alerts';
import { toFilterData } from './saved-filter-search';

export interface SaveFilterDialogProps {
  open: boolean;
  onClose: () => void;
  /** What is saved: every filter of this search and its sort. */
  search: SearchState;
  /**
   * The name it was saved under (trimmed): the page's confirmation says it, and whether the alerts
   * were turned on with it (SPEC-008 BR-008-14).
   */
  onSaved: (name: string, alertsOn: boolean) => void;
}

// The API keeps names short; the field says no more than it will take (MAX_NAME_LENGTH).
const MAX_NAME_LENGTH = 100;

/**
 * SPEC-005 "Salvar filtro" (signed in): names the current filters and sort and sends them all
 * (BR-007-10). The API's own refusals (name taken, limit reached, unconfirmed e-mail) are shown in
 * the field, in their catalogue words (AR-39); the dialog stays open for another try.
 *
 * SPEC-008 BR-008-14 (frame "Salvar filtro", owner-approved choice 5A): an unchecked "Avisar sobre
 * novidades deste filtro". Checked, the filter is created and then its alerts are turned on with a
 * second request. If that one fails the filter stays saved: the dialog says so and "Tentar de novo"
 * repeats only the second request, never the creation, so there is never a second filter.
 */
export default function SaveFilterDialog({
  open,
  onClose,
  search,
  onSaved,
}: SaveFilterDialogProps) {
  const t = useTranslations('search.saved.dialog');
  const tSaved = useTranslations('search.saved');
  const tAlerts = useTranslations('savedFilters.alerts');
  const tCommon = useTranslations('common');
  const apiErrorMessage = useApiErrorMessage();
  const { saveFilter, setFilterAlerts, isAuthenticated, accountKey, savedFilters, limit } =
    useSavedFilters();
  // SPEC-007 frame s4: with the limit known and the count at it, the dialog opens already warning
  const atLimit = limit !== null && savedFilters.length >= limit;
  const { show: showAccountPrompt, prompt: accountPrompt } = useAccountPrompt();
  const titleId = useId();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  // SPEC-007 P3-B: at the limit the way out is to delete a filter, which is on the page that manages them
  const [limitReached, setLimitReached] = useState(false);
  const [saving, setSaving] = useState(false);
  // SPEC-008 frame choice 5A: asks for the alerts with the save; never ticked for the person
  const [alerts, setAlerts] = useState(false);
  // the filter is saved but its alerts are not on: what failed, and which filter a retry is for
  const [pendingAlerts, setPendingAlerts] = useState<{
    id: string;
    name: string;
    failure: AlertsFailure;
    attempt: number;
  } | null>(null);
  const alertsId = useId();
  const alertsHelpId = useId();

  // DS-21: at the limit the name field is off, so the way out ("Gerenciar filtros") takes the focus
  // the field would have had. A stable callback: it runs once, when the link mounts.
  const focusOnMount = useCallback((element: HTMLAnchorElement | null) => element?.focus(), []);

  const reset = () => {
    setName('');
    setError(null);
    setLimitReached(false);
    setAlerts(false);
    setPendingAlerts(null);
    setSaving(false);
  };

  // SC-02: what the dialog holds (a filter saved a moment ago, the ticked box, a request under way)
  // belongs to the account that opened it. `account` is that account, null while nobody is signed
  // in. When it changes (a sign-out, or another account taking over with none in between) the
  // state is reset while rendering, as React advises for state that follows a prop, and the dialog
  // goes away: nothing can be saved then, and the next account opens a clean one.
  const account = isAuthenticated ? accountKey : null;
  const [seenAccount, setSeenAccount] = useState(account);
  if (seenAccount !== account) {
    setSeenAccount(account);
    reset();
  }
  // Counts the changes of account. A request notes the count when it starts and, when it answers,
  // does nothing at all if the count moved: the answer belongs to an account that is gone, so it
  // is never reported, shown or allowed to close or wipe the dialog of the next one.
  const epoch = useRef(0);
  const shownFor = useRef(account);
  // A layout effect, so the count moves inside the commit of the render that shows the new account:
  // no answer can be handled between that render and the count (SC-33).
  const countedFor = useRef(account);
  useLayoutEffect(() => {
    if (countedFor.current !== account) epoch.current += 1;
    countedFor.current = account;
  }, [account]);
  useEffect(() => {
    const before = shownFor.current;
    shownFor.current = account;
    // signed out, or one account replaced by another with no sign-out in between
    const switched = before !== null && account !== null && before !== account;
    if (open && (!isAuthenticated || switched)) onClose();
  }, [open, isAuthenticated, account, onClose]);

  const close = () => {
    if (saving) return;
    // the filter was saved before the alerts failed: leaving is a save without them
    if (pendingAlerts !== null) onSaved(pendingAlerts.name, false);
    reset();
    onClose();
  };

  /**
   * Turns the alerts of a filter that exists on; never throws: a failure is the dialog's state.
   * `current` says the account that started the request is still the one using the dialog.
   */
  const turnOnAlerts = async (
    id: string,
    savedName: string,
    attempt: number,
    current: () => boolean,
  ) => {
    try {
      const changed = await setFilterAlerts(id, true);
      if (!current()) return;
      reset();
      onClose();
      // null: nobody is signed in any more, so the filter was saved and its alerts were not touched
      onSaved(savedName, changed !== null);
    } catch (failure: unknown) {
      if (!current()) return;
      setPendingAlerts({ id, name: savedName, failure: alertsFailureOf(failure), attempt });
    }
  };

  const retryAlerts = async () => {
    if (pendingAlerts === null) return;
    const started = epoch.current;
    const current = () => epoch.current === started;
    setSaving(true);
    try {
      await turnOnAlerts(pendingAlerts.id, pendingAlerts.name, pendingAlerts.attempt + 1, current);
    } finally {
      if (current()) setSaving(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed === '') {
      setError(t('nameRequired'));
      return;
    }
    const started = epoch.current;
    const current = () => epoch.current === started;
    setSaving(true);
    setError(null);
    setLimitReached(false);
    try {
      const saved = await saveFilter(trimmed, toFilterData(search));
      if (!current()) return;
      if (saved === null) {
        // no signed-in account (BR-005-02): nothing was sent or saved, so it is not reported as saved
        reset();
        onClose();
        showAccountPrompt('search');
      } else if (alerts) {
        await turnOnAlerts(saved._id, trimmed, 1, current);
      } else {
        reset();
        onClose();
        onSaved(trimmed, false);
      }
    } catch (failure: unknown) {
      if (!current()) return;
      setError(apiErrorMessage(failure));
      setLimitReached(failure instanceof ApiError && failure.code === 'SAVED_FILTER_LIMIT_REACHED');
    } finally {
      if (current()) setSaving(false);
    }
  };

  return (
    <>
      <Dialog open={open} onClose={close} maxWidth="xs" fullWidth aria-labelledby={titleId}>
        {pendingAlerts !== null ? (
          <>
            <DialogTitle id={titleId} variant="h4" component="h2">
              {t('title')}
            </DialogTitle>
            <DialogContent>
              <Typography>{t('alerts.savedTitle', { name: pendingAlerts.name })}</Typography>
              <Box sx={{ mt: 2 }}>
                {/* a new key per attempt, so a second failure is announced again */}
                <InlineAlert
                  key={pendingAlerts.attempt}
                  severity="warning"
                  role="alert"
                  action={
                    pendingAlerts.failure === 'refused' ? undefined : (
                      <BusyButton
                        variant="outlined"
                        busy={saving}
                        busyLabel={t('alerts.retrying')}
                        onClick={() => void retryAlerts()}
                        // eslint-disable-next-line jsx-a11y/no-autofocus -- the name field it replaces had the focus; the one way forward takes it (DS-21)
                        autoFocus
                      >
                        {t('alerts.retry')}
                      </BusyButton>
                    )
                  }
                >
                  {pendingAlerts.failure === 'refused'
                    ? tAlerts('refused')
                    : pendingAlerts.failure === 'tooMany'
                      ? tAlerts('tooMany')
                      : tAlerts('failedOn')}
                </InlineAlert>
              </Box>
            </DialogContent>
            <DialogActions sx={{ px: 3, pb: 2 }}>
              <Button
                variant="text"
                onClick={close}
                disabled={saving}
                // eslint-disable-next-line jsx-a11y/no-autofocus -- with no retry, closing is the one way forward and takes the focus (DS-21)
                autoFocus={pendingAlerts.failure === 'refused'}
              >
                {tCommon('close')}
              </Button>
            </DialogActions>
          </>
        ) : (
          <form onSubmit={submit} noValidate>
            <DialogTitle id={titleId} variant="h4" component="h2">
              {t('title')}
            </DialogTitle>
            <DialogContent>
              {atLimit ? (
                <Box sx={{ mb: 2 }}>
                  <InlineAlert
                    severity="warning"
                    action={
                      <MuiLink component={Link} href="/saved-filters" ref={focusOnMount}>
                        {tSaved('manage')}
                      </MuiLink>
                    }
                  >
                    {t('limitReached', { limit })}
                  </InlineAlert>
                </Box>
              ) : null}
              <TextField
                // eslint-disable-next-line jsx-a11y/no-autofocus -- focus moves to the name field when this modal dialog opens (DS-21)
                autoFocus
                margin="dense"
                fullWidth
                disabled={atLimit}
                label={t('name')}
                value={name}
                onChange={(event) => setName(event.target.value)}
                error={error !== null}
                helperText={error ?? t('help')}
                slotProps={{ htmlInput: { maxLength: MAX_NAME_LENGTH } }}
              />
              {limitReached ? (
                <MuiLink
                  component={Link}
                  href="/saved-filters"
                  sx={{ display: 'inline-block', mt: 1 }}
                >
                  {tSaved('manage')}
                </MuiLink>
              ) : null}
              <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 0.5, mt: 1 }}>
                <Checkbox
                  id={alertsId}
                  checked={alerts}
                  disabled={atLimit || saving}
                  onChange={(event) => setAlerts(event.target.checked)}
                  slotProps={{ input: { 'aria-describedby': alertsHelpId } }}
                  // DS-16: a 44 px target, its box lined up with the field's text
                  sx={(theme) => ({
                    width: theme.spacing(5.5),
                    height: theme.spacing(5.5),
                    ml: -1.25,
                  })}
                />
                <Box sx={{ pt: 1.25, minWidth: 0 }}>
                  <Typography
                    component="label"
                    htmlFor={alertsId}
                    variant="subtitle2"
                    sx={{ display: 'block' }}
                  >
                    {t('alerts.label')}
                  </Typography>
                  <Typography id={alertsHelpId} variant="body2" sx={{ color: 'text.secondary' }}>
                    {t('alerts.help')}
                  </Typography>
                </Box>
              </Box>
            </DialogContent>
            <DialogActions sx={{ px: 3, pb: 2 }}>
              <Button variant="text" onClick={close} disabled={saving}>
                {tCommon('cancel')}
              </Button>
              <BusyButton
                type="submit"
                variant="contained"
                busy={saving}
                busyLabel={t('saving')}
                disabled={atLimit}
              >
                {tCommon('save')}
              </BusyButton>
            </DialogActions>
          </form>
        )}
      </Dialog>
      {accountPrompt}
    </>
  );
}
