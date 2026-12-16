'use client';

import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import Stack from '@mui/material/Stack';
import Switch from '@mui/material/Switch';
import Typography from '@mui/material/Typography';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import { NOTIFICATION_PREFERENCES_PATH } from '@/app/components/notifications/PreferencesLink';
import DateText from '@/app/components/patterns/DateText';
import InlineAlert from '@/app/components/patterns/InlineAlert';
import StatusBadge from '@/app/components/patterns/StatusBadge';
import { useSavedFilters, type SavedFilter } from '@/app/contexts/SavedFiltersContext';
import { alertsAreOn, alertsFailureOf, type AlertsFailure } from './saved-filter-alerts';

export interface SavedFilterAlertsProps {
  filter: SavedFilter;
  /**
   * The account turned the "new properties in saved filters" e-mail notice off in its preferences,
   * so a filter with alerts on would send nothing (frame choice 6A).
   */
  emailNoticeOff: boolean;
  /** The API answered: the page says it (`enabled` is what was asked for). */
  onChanged: (filter: SavedFilter, enabled: boolean) => void;
}

/**
 * SPEC-008 BR-008-14, BR-008-15 (frame "Filtros salvos", owner-approved choices 4A and 6A): the
 * alert switch of one saved filter, under its row. The switch shows the position asked for while the
 * request runs and is held with "Salvando"; the list shows the new state only from the API's answer,
 * and a failure puts the switch back with its reason in the row (a filter the search refuses, 400,
 * keeps it held: asking again would be refused the same way). The switch is named by a real
 * `<label>` and, for a screen reader, by the filter too (WCAG 2.5.3: the visible words come first);
 * the state is a badge with a word, never colour alone (DS-10). With the alerts on and the e-mail
 * notice off in the preferences, the row says no e-mail will be sent and links there.
 */
export default function SavedFilterAlerts({
  filter,
  emailNoticeOff,
  onChanged,
}: SavedFilterAlertsProps) {
  const t = useTranslations('savedFilters.alerts');
  const { setFilterAlerts } = useSavedFilters();
  const inputId = useId();
  const captionId = useId();
  const extrasId = useId();
  // the position asked for while the request runs; null when none is
  const [asked, setAsked] = useState<boolean | null>(null);
  const [failure, setFailure] = useState<{ kind: AlertsFailure; enabled: boolean } | null>(null);
  // DS-21: holding the switch drops the focus from it; the keyboard gets it back when it is released
  const input = useRef<HTMLInputElement>(null);
  const refocus = useRef(false);

  useEffect(() => {
    if (asked !== null || !refocus.current) return;
    refocus.current = false;
    // only when focus was lost with the switch; a person who moved on keeps where they are
    if (document.activeElement === document.body) input.current?.focus();
  }, [asked]);

  const saving = asked !== null;
  const refused = failure?.kind === 'refused';
  const checked = asked ?? alertsAreOn(filter);
  const on = alertsAreOn(filter);
  const showWarning = on && emailNoticeOff;
  const hasExtras = failure !== null || showWarning;

  const toggle = async (enabled: boolean) => {
    if (saving) return;
    refocus.current = document.activeElement === input.current;
    setAsked(enabled);
    setFailure(null);
    try {
      const changed = await setFilterAlerts(filter._id, enabled);
      // null: nobody is signed in any more, so nothing changed
      if (changed !== null) onChanged(changed, enabled);
    } catch (error: unknown) {
      setFailure({ kind: alertsFailureOf(error), enabled });
    } finally {
      setAsked(null);
    }
  };

  const date = () => (filter.alertsEnabledAt ? <DateText value={filter.alertsEnabledAt} /> : null);
  const failureText = (current: { kind: AlertsFailure; enabled: boolean }) => {
    if (current.kind === 'refused') return t('refused');
    if (current.kind === 'tooMany') return t('tooMany');
    return current.enabled ? t('failedOn') : t('failedOff');
  };

  const describedBy = [saving ? null : captionId, hasExtras ? extrasId : null]
    .filter(Boolean)
    .join(' ');

  return (
    <Box sx={{ mt: 2, pt: 1, borderTop: 1, borderColor: 'divider' }}>
      <Stack
        direction="row"
        useFlexGap
        sx={{ flexWrap: 'wrap', alignItems: 'center', columnGap: 1, rowGap: 0 }}
      >
        <Switch
          id={inputId}
          checked={checked}
          disabled={saving || refused}
          onChange={(event) => void toggle(event.target.checked)}
          inputRef={input}
          // the thumb lines up with the row's text, as the frame has it
          sx={{ ml: -1.25 }}
          slotProps={{
            input: {
              role: 'switch',
              'aria-label': t('switchLabel', { name: filter.name }),
              'aria-describedby': describedBy || undefined,
              'aria-busy': saving || undefined,
            },
          }}
        />
        <Typography
          component="label"
          htmlFor={inputId}
          variant="subtitle2"
          // DS-16: the words are a 44 px target too
          sx={{ display: 'inline-flex', alignItems: 'center', minHeight: 44 }}
        >
          {t('label')}
        </Typography>
        {saving ? null : (
          <StatusBadge status={on ? 'onTime' : 'cancelled'} label={on ? t('on') : t('off')} />
        )}
      </Stack>
      {/* always mounted, so a screen reader hears "Salvando" when it appears (DS-21) */}
      <Box role="status" sx={{ pl: { sm: 7 } }}>
        {saving ? (
          <Typography
            variant="body2"
            sx={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 0.75,
              color: 'text.secondary',
            }}
          >
            <CircularProgress size={16} color="inherit" aria-hidden />
            {t('saving')}
          </Typography>
        ) : null}
      </Box>
      {saving ? null : (
        <Typography
          id={captionId}
          variant="body2"
          sx={{ color: 'text.secondary', pl: { sm: 7 }, overflowWrap: 'anywhere' }}
        >
          {on
            ? filter.alertsEnabledAt
              ? t.rich('captionOn', { date })
              : t('captionOnNoDate')
            : t('captionOff')}
        </Typography>
      )}
      {hasExtras ? (
        <Stack id={extrasId} spacing={1} sx={{ mt: 1 }}>
          {failure ? (
            <InlineAlert
              severity={
                failure.kind === 'tooMany'
                  ? 'info'
                  : failure.kind === 'refused'
                    ? 'warning'
                    : 'error'
              }
              role="alert"
            >
              {failureText(failure)}
            </InlineAlert>
          ) : null}
          {showWarning ? (
            <InlineAlert
              severity="warning"
              role="status"
              action={
                <Button component={Link} href={NOTIFICATION_PREFERENCES_PATH} variant="text">
                  {t('openPreferences')}
                </Button>
              }
            >
              {t('emailOff')}
            </InlineAlert>
          ) : null}
        </Stack>
      ) : null}
    </Box>
  );
}
