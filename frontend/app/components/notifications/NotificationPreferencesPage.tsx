'use client';

import MailOutlined from '@mui/icons-material/MailOutlined';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import Chip from '@mui/material/Chip';
import Skeleton from '@mui/material/Skeleton';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { visuallyHidden } from '@mui/utils';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import ErrorState from '@/app/components/patterns/ErrorState';
import InlineAlert from '@/app/components/patterns/InlineAlert';
import PageHeader from '@/app/components/patterns/PageHeader';
import PageShell from '@/app/components/patterns/PageShell';
import StatusBadge from '@/app/components/patterns/StatusBadge';
import Toast from '@/app/components/patterns/Toast';
import PrivacySection from '@/app/components/privacy/PrivacySection';
import { useAuth } from '@/app/contexts/AuthContext';
import { apiFetch, apiJson } from '@/lib/api-client';
import { ApiError, readApiError, useApiErrorMessage } from '@/lib/api-error';
import { reportClientError } from '@/lib/report-client-error';
import {
  ACCOUNT_EVENTS,
  CHANNEL,
  NOTIFICATIONS_API,
  PROPERTY_EVENTS,
  REMINDER_EVENTS,
  isEmailOn,
  preferencesSchema,
  type Preference,
  type SwitchEvent,
} from './notifications-api';
import PreferenceSwitchRow from './PreferenceSwitchRow';
import UnconfirmedEmailAlert from './UnconfirmedEmailAlert';

type Load = { name: 'loading' } | { name: 'failed' } | { name: 'ready'; preferences: Preference[] };

async function readPreferences(): Promise<Preference[]> {
  const parsed = preferencesSchema.safeParse(await apiJson<unknown>(NOTIFICATIONS_API.preferences));
  if (!parsed.success) throw new Error('the preferences answer has an unexpected shape');
  return parsed.data.preferences;
}

/** `preferences` with the e-mail channel of `eventType` set to `enabled`. */
function withEmail(
  preferences: readonly Preference[],
  eventType: string,
  enabled: boolean,
): Preference[] {
  return preferences.map((preference) =>
    preference.eventType === eventType
      ? {
          ...preference,
          channels: preference.channels.map((entry) =>
            entry.channel === CHANNEL ? { ...entry, enabled } : entry,
          ),
        }
      : preference,
  );
}

function Skeletons() {
  const t = useTranslations('notifications.preferences');
  return (
    <Stack spacing={3} role="status" aria-live="polite">
      <Box component="span" sx={visuallyHidden}>
        {t('loading')}
      </Box>
      {[0, 1].map((index) => (
        <Skeleton key={index} variant="rounded" height={160} aria-hidden />
      ))}
    </Stack>
  );
}

/** The line that says the channel, in the two cards that have switches (frame: chip and note). */
function ChannelNote() {
  const t = useTranslations('notifications.preferences.channel');
  return (
    <Stack
      direction="row"
      useFlexGap
      sx={{ flexWrap: 'wrap', alignItems: 'center', columnGap: 1.5, rowGap: 1, pb: 1.5 }}
    >
      <Chip size="small" icon={<MailOutlined />} label={t('email')} />
      <Typography variant="caption" sx={{ color: 'text.secondary' }}>
        {t('note')}
      </Typography>
    </Stack>
  );
}

const rowsList = { listStyle: 'none', m: 0, p: 0 } as const;

/**
 * SPEC-008 BR-008-02, BR-008-05, BR-008-07 (frame "Preferências de notificação", owner-approved on
 * issue #8, choices 1A 2A 3A): the signed-in account's notices. Each optional one is a switch that
 * saves at once, by e-mail (the only channel, BR-008-03); the account notices are text with
 * "Sempre enviado", never a switch. Only what the API offers the account and the frame shows has a
 * row: an event of another persona (the Radar, the journey) or one added later is left out
 * silently. SC-15: it renders the account's own choices and logs none of it.
 */
export default function NotificationPreferencesPage() {
  const t = useTranslations('notifications.preferences');
  const apiErrorMessage = useApiErrorMessage();
  const { isAuthenticated, user } = useAuth();
  const [load, setLoad] = useState<Load>({ name: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const [failure, setFailure] = useState<{ eventType: string; message: string } | null>(null);
  const [tooMany, setTooMany] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  // the events being saved right now, read by the answers of the other saves (see `toggle`)
  const inFlight = useRef(new Set<string>());
  // DS-21: disabling a switch under way drops focus from it; the one the keyboard was on gets it back
  const inputs = useRef(new Map<string, HTMLInputElement>());
  const pendingFocus = useRef(new Set<string>());

  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;
    readPreferences().then(
      (preferences) => {
        if (!cancelled) setLoad({ name: 'ready', preferences });
      },
      (error: unknown) => {
        if (cancelled) return;
        reportClientError(error, { where: 'NotificationPreferencesPage.load' });
        setLoad({ name: 'failed' });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, attempt]);

  useEffect(() => {
    for (const eventType of [...pendingFocus.current]) {
      if (saving.has(eventType)) continue;
      pendingFocus.current.delete(eventType);
      const input = inputs.current.get(eventType);
      // only when focus was lost with the switch; a person who moved on keeps where they are
      if (input && document.activeElement === document.body) input.focus();
    }
  }, [saving]);

  const retry = useCallback(() => {
    setLoad({ name: 'loading' });
    setAttempt((current) => current + 1);
  }, []);

  const setPreferences = (update: (current: Preference[]) => Preference[]) =>
    setLoad((current) =>
      current.name === 'ready'
        ? { name: 'ready', preferences: update(current.preferences) }
        : current,
    );

  const toggle = async (eventType: SwitchEvent, enabled: boolean, hadFocus: boolean) => {
    if (inFlight.current.has(eventType)) return;
    inFlight.current.add(eventType);
    setSaving(new Set(inFlight.current));
    setFailure(null);
    setTooMany(false);
    // optimistic: the switch shows the new position at once (it is held until the API answers)
    setPreferences((current) => withEmail(current, eventType, enabled));
    try {
      const response = await apiFetch(NOTIFICATIONS_API.preferences, {
        method: 'PUT',
        // BR-008-02: only the event that changed; the answer is the whole list
        json: { preferences: [{ eventType, channel: CHANNEL, enabled }] },
      });
      if (!response.ok) throw await readApiError(response);
      // the API saved it (200): an answer that cannot be read is no reason to roll the switch back
      const answer = preferencesSchema.safeParse(await response.json().catch(() => null));
      if (answer.success) {
        // only this event's item is taken from the answer: the list in it was made at the moment
        // of this save, so an older answer must never overwrite a switch changed (or answered)
        // since. The list read on load stays the source of every other event.
        const saved = answer.data.preferences.find((item) => item.eventType === eventType);
        if (saved) {
          setPreferences((current) =>
            current.map((item) => (item.eventType === eventType ? saved : item)),
          );
        }
      }
      setToast(t('saved'));
    } catch (error: unknown) {
      setPreferences((current) => withEmail(current, eventType, !enabled));
      if (
        error instanceof ApiError &&
        (error.status === 429 || error.code === 'TOO_MANY_REQUESTS')
      ) {
        setTooMany(true);
      } else {
        // a fault (network, server, an answer that is no error body) has one plain sentence; a
        // refusal the API explains (NOTIFICATION_*, BR-008-03/05/07) is said in its own words
        const fault =
          !(error instanceof ApiError) ||
          error.status >= 500 ||
          error.code === 'UNKNOWN' ||
          error.code === 'BACKEND_UNAVAILABLE';
        if (fault) reportClientError(error, { where: 'NotificationPreferencesPage.save' });
        setFailure({ eventType, message: fault ? t('saveFailed') : apiErrorMessage(error) });
      }
    } finally {
      inFlight.current.delete(eventType);
      if (hadFocus) pendingFocus.current.add(eventType);
      setSaving(new Set(inFlight.current));
    }
  };

  const preferences = load.name === 'ready' ? load.preferences : [];
  const switchable = (eventType: SwitchEvent) =>
    preferences.find((preference) => preference.eventType === eventType && !preference.locked);
  const offered = (events: readonly SwitchEvent[]) =>
    events.flatMap((eventType) => {
      const preference = switchable(eventType);
      return preference ? [{ eventType, on: isEmailOn(preference) }] : [];
    });
  const propertyRows = offered(PROPERTY_EVENTS);
  const reminderRows = offered(REMINDER_EVENTS);
  const accountEvents = ACCOUNT_EVENTS.filter((eventType) =>
    preferences.some((preference) => preference.eventType === eventType && preference.locked),
  );

  /** Where the choice behind a notice is made, when it is another page (frame links). */
  const linkOf = (eventType: SwitchEvent) => {
    switch (eventType) {
      case 'SAVED_FILTER_NEW_PROPERTIES':
        return { href: '/saved-filters', label: t('links.SAVED_FILTER_NEW_PROPERTIES') };
      case 'PROPERTY_DATE_REMINDER':
        return { href: '/reminders', label: t('links.PROPERTY_DATE_REMINDER') };
      default:
        return undefined;
    }
  };

  const renderSwitch = ({ eventType, on }: { eventType: SwitchEvent; on: boolean }) => {
    const link = linkOf(eventType);
    return (
      <PreferenceSwitchRow
        key={eventType}
        label={t(`events.${eventType}.label`)}
        description={t(`events.${eventType}.description`)}
        {...(link ? { link } : {})}
        checked={on}
        saving={saving.has(eventType)}
        failure={failure?.eventType === eventType ? failure.message : null}
        onChange={(enabled) => {
          const hadFocus = document.activeElement === inputs.current.get(eventType);
          void toggle(eventType, enabled, hadFocus);
        }}
        inputRef={(input) => {
          if (input) inputs.current.set(eventType, input);
          else inputs.current.delete(eventType);
        }}
      />
    );
  };

  return (
    <PageShell width="reading">
      <PageHeader title={t('title')} summary={t('summary')} />
      {user?.emailVerified === false ? (
        <UnconfirmedEmailAlert key={user._id} email={user.email} />
      ) : null}
      {tooMany ? (
        <InlineAlert severity="info" role="alert">
          {t('tooManyChanges')}
        </InlineAlert>
      ) : null}
      {load.name === 'loading' ? <Skeletons /> : null}
      {load.name === 'failed' ? (
        <Card>
          <ErrorState
            title={t('loadFailed.title')}
            message={t('loadFailed.message')}
            onRetry={retry}
          />
        </Card>
      ) : null}
      {load.name === 'ready' ? (
        <Stack spacing={3}>
          {propertyRows.length > 0 ? (
            <PrivacySection
              title={t('cards.properties.title')}
              description={t('cards.properties.description')}
            >
              <Box>
                <ChannelNote />
                <Box component="ul" sx={rowsList}>
                  {propertyRows.map(renderSwitch)}
                </Box>
              </Box>
            </PrivacySection>
          ) : null}
          {reminderRows.length > 0 ? (
            <PrivacySection title={t('cards.reminders.title')}>
              <Box>
                <ChannelNote />
                <Box component="ul" sx={rowsList}>
                  {reminderRows.map(renderSwitch)}
                </Box>
              </Box>
            </PrivacySection>
          ) : null}
          {accountEvents.length > 0 ? (
            <PrivacySection
              title={t('cards.account.title')}
              description={t('cards.account.description')}
            >
              <Box component="ul" sx={rowsList}>
                {accountEvents.map((eventType) => (
                  <Box
                    key={eventType}
                    component="li"
                    sx={{
                      borderTop: 1,
                      borderColor: 'divider',
                      py: 1,
                      minHeight: 44,
                      display: 'flex',
                      flexDirection: { xs: 'column', sm: 'row' },
                      alignItems: { xs: 'flex-start', sm: 'center' },
                      justifyContent: 'space-between',
                      gap: { xs: 1, sm: 2 },
                    }}
                  >
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="subtitle2" component="strong" sx={{ display: 'block' }}>
                        {t(`events.${eventType}.label`)}
                      </Typography>
                      <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                        {t(`events.${eventType}.description`)}
                      </Typography>
                    </Box>
                    <StatusBadge status="neutral" label={t('cards.account.always')} />
                  </Box>
                ))}
              </Box>
            </PrivacySection>
          ) : null}
        </Stack>
      ) : null}
      <Toast message={toast} onClose={() => setToast(null)} />
    </PageShell>
  );
}
