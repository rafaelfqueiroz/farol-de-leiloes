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
import { useScheduledReminders } from '@/app/components/reminders/use-scheduled-reminders';
import { useBringIntoView } from '@/app/components/patterns/use-bring-into-view';
import { currentAuthGeneration } from '@/lib/api-client';
import { useApiErrorMessage } from '@/lib/api-error';
import { reportClientError } from '@/lib/report-client-error';
import {
  ACCOUNT_EVENTS,
  CHANNEL,
  PROPERTY_EVENTS,
  REMINDER_EVENTS,
  isEmailOn,
  isSaveFault,
  isTooManyChanges,
  readPreferences,
  saveEmailPreference,
  type Preference,
  type SavedPreference,
  type SwitchEvent,
} from './notifications-api';
import PreferenceSwitchRow from './PreferenceSwitchRow';
import ReminderEmailsOffDialog from './ReminderEmailsOffDialog';
import UnconfirmedEmailAlert from './UnconfirmedEmailAlert';

type Load = { name: 'loading' } | { name: 'failed' } | { name: 'ready'; preferences: Preference[] };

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
 * saves at once, by e-mail (the only channel, BR-008-03); turning reminder e-mails off while
 * reminders are scheduled asks first, with the count, because it cancels them (BR-008-06, frames
 * F4a and F4d). The account notices are text with "Sempre enviado", never a switch. Only what the API offers the account and the frame shows has a
 * row: an event of another persona (the Radar, the journey) or one added later is left out
 * silently. SC-15: it renders the account's own choices and logs none of it.
 */
function PreferencesContent() {
  const t = useTranslations('notifications.preferences');
  const apiErrorMessage = useApiErrorMessage();
  const { isAuthenticated, user } = useAuth();
  const [load, setLoad] = useState<Load>({ name: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const [failure, setFailure] = useState<{ eventType: string; message: string } | null>(null);
  const [tooMany, setTooMany] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const { countScheduled, reload: reloadReminders } = useScheduledReminders();
  // the confirmation of turning reminder e-mails off: how many it asks about, and its own save
  const [confirm, setConfirm] = useState<{
    count: number;
    busy: boolean;
    error: string | null;
  } | null>(null);
  // frame F5e: scheduled reminders of an account whose reminder e-mails are off (a one-click
  // unsubscribe leaves them until their send time)
  const [waiting, setWaiting] = useState(0);
  const tReminders = useTranslations('reminders');
  // DS-21 (frame F4d): when the confirmation closes, the focus goes back to the switch
  const focusAfterConfirm = useRef(false);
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

  const remindersWereOff =
    load.name === 'ready' &&
    load.preferences.some(
      (preference) => preference.eventType === 'PROPERTY_DATE_REMINDER' && !isEmailOn(preference),
    );
  // asked once for the list as read; after that a save says what became of them
  const counted = useRef(false);
  useEffect(() => {
    if (load.name !== 'ready' || counted.current) return;
    counted.current = true;
    if (!remindersWereOff) return;
    const generation = currentAuthGeneration();
    countScheduled().then(
      (count) => {
        if (currentAuthGeneration() === generation) setWaiting(count);
      },
      (error: unknown) => {
        if (currentAuthGeneration() !== generation) return;
        reportClientError(error, { where: 'NotificationPreferencesPage.countReminders' });
      },
    );
  }, [load.name, remindersWereOff, countScheduled]);

  useEffect(() => {
    for (const eventType of [...pendingFocus.current]) {
      if (saving.has(eventType)) continue;
      pendingFocus.current.delete(eventType);
      const input = inputs.current.get(eventType);
      // only when focus was lost with the switch; a person who moved on keeps where they are
      if (input && document.activeElement === document.body) input.focus();
    }
  }, [saving]);

  useEffect(() => {
    if (confirm !== null || !focusAfterConfirm.current) return;
    focusAfterConfirm.current = false;
    inputs.current.get('PROPERTY_DATE_REMINDER')?.focus();
  }, [confirm]);

  // DS-19, DS-21: the alert at the top is out of sight from a switch low in the page. Declared after
  // the effects that give a switch its focus back: focusing scrolls too, and the alert is to win
  const tooManyRef = useBringIntoView<HTMLDivElement>(tooMany ? t('tooManyChanges') : null);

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

  /** Holds the switch of `eventType` while something is under way for it. */
  const hold = (eventType: SwitchEvent) => {
    inFlight.current.add(eventType);
    setSaving(new Set(inFlight.current));
    setFailure(null);
    setTooMany(false);
  };

  const release = (eventType: SwitchEvent, hadFocus: boolean) => {
    inFlight.current.delete(eventType);
    if (hadFocus) pendingFocus.current.add(eventType);
    setSaving(new Set(inFlight.current));
  };

  /** What the API now has of the saved event, and the toast that says what was done. */
  const applySaved = (eventType: SwitchEvent, saved: SavedPreference) => {
    // only this event's item is taken from the answer: the list in it was made at the moment of
    // this save, so an older answer must never overwrite a switch changed (or answered) since.
    // The list read on load stays the source of every other event.
    const { preference, cancelledReminders } = saved;
    if (preference) {
      setPreferences((current) =>
        current.map((item) => (item.eventType === eventType ? preference : item)),
      );
    }
    setToast(
      cancelledReminders > 0 ? t('savedCancelled', { count: cancelledReminders }) : t('saved'),
    );
    // the reminders the sidebar counts and /reminders lists have changed with it
    if (cancelledReminders > 0) void reloadReminders();
  };

  /** The words of a failed save; a fault is reported, a limit or a refusal is not. */
  const failureOf = (error: unknown, where: string): string => {
    if (isTooManyChanges(error)) return t('tooManyChanges');
    // a fault has one plain sentence; a refusal the API explains (NOTIFICATION_*,
    // BR-008-03/05/07) is said in its own words
    if (!isSaveFault(error)) return apiErrorMessage(error);
    reportClientError(error, { where });
    return t('saveFailed');
  };

  const toggle = async (eventType: SwitchEvent, enabled: boolean, hadFocus: boolean) => {
    if (inFlight.current.has(eventType)) return;
    hold(eventType);
    // optimistic: the switch shows the new position at once (it is held until the API answers)
    setPreferences((current) => withEmail(current, eventType, enabled));
    try {
      applySaved(eventType, await saveEmailPreference(eventType, enabled));
    } catch (error: unknown) {
      setPreferences((current) => withEmail(current, eventType, !enabled));
      const message = failureOf(error, 'NotificationPreferencesPage.save');
      if (isTooManyChanges(error)) setTooMany(true);
      else setFailure({ eventType, message });
    } finally {
      release(eventType, hadFocus);
    }
  };

  /**
   * Frames F4a and F4d: the switch is held, still on, while the scheduled reminders are counted.
   * With none it saves as any other switch; with some it asks first; if the count fails nothing is
   * turned off.
   */
  const turnRemindersOff = async (hadFocus: boolean) => {
    const eventType = 'PROPERTY_DATE_REMINDER';
    if (inFlight.current.has(eventType)) return;
    hold(eventType);
    // SC-02, BR-001-18: noted before the count. A count that lands after the session changed
    // belongs to an older one: nothing is saved, asked or said for it.
    const generation = currentAuthGeneration();
    let count: number | null = null;
    try {
      count = await countScheduled();
    } catch (error: unknown) {
      if (currentAuthGeneration() === generation) {
        reportClientError(error, { where: 'NotificationPreferencesPage.countReminders' });
        setFailure({ eventType, message: t('saveFailed') });
      }
    }
    if (count === null || currentAuthGeneration() !== generation) {
      release(eventType, hadFocus);
      return;
    }
    release(eventType, false);
    setWaiting(count);
    if (count === 0) await toggle(eventType, false, hadFocus);
    else setConfirm({ count, busy: false, error: null });
  };

  const closeConfirm = () => {
    focusAfterConfirm.current = true;
    setConfirm(null);
  };

  /** The switch moves only now (frame F4d): the API turns it off and cancels in one step. */
  const confirmRemindersOff = async () => {
    const eventType = 'PROPERTY_DATE_REMINDER';
    setConfirm((current) => (current ? { ...current, busy: true, error: null } : current));
    try {
      const saved = await saveEmailPreference(eventType, false);
      setPreferences((current) => withEmail(current, eventType, false));
      applySaved(eventType, saved);
      setWaiting(0); // the API cancelled them with the choice
      closeConfirm();
    } catch (error: unknown) {
      const message = failureOf(error, 'NotificationPreferencesPage.turnRemindersOff');
      setConfirm((current) => (current ? { ...current, busy: false, error: message } : current));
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
        note={
          eventType === 'PROPERTY_DATE_REMINDER' && !on && waiting > 0
            ? tReminders('emailsOffScheduled', { count: waiting })
            : null
        }
        saving={saving.has(eventType)}
        failure={failure?.eventType === eventType ? failure.message : null}
        onChange={(enabled) => {
          const hadFocus = document.activeElement === inputs.current.get(eventType);
          if (eventType === 'PROPERTY_DATE_REMINDER' && !enabled) void turnRemindersOff(hadFocus);
          else void toggle(eventType, enabled, hadFocus);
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
      {user?.emailVerified === false ? <UnconfirmedEmailAlert email={user.email} /> : null}
      {tooMany ? (
        // the margin keeps it clear of the top bar, which stays over the page as it scrolls
        <Box
          ref={tooManyRef}
          sx={{
            scrollMarginTop: (theme) => ({
              xs: `calc(${theme.layout.topbarCompactHeight}px + ${theme.spacing(2)})`,
              md: `calc(${theme.layout.topbarHeight}px + ${theme.spacing(2)})`,
            }),
          }}
        >
          <InlineAlert severity="info" role="alert">
            {t('tooManyChanges')}
          </InlineAlert>
        </Box>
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
      {confirm ? (
        <ReminderEmailsOffDialog
          count={confirm.count}
          busy={confirm.busy}
          error={confirm.error}
          onConfirm={() => void confirmRemindersOff()}
          onClose={closeConfirm}
        />
      ) : null}
      <Toast message={toast} onClose={() => setToast(null)} />
    </PageShell>
  );
}

/**
 * SC-02: what the page holds (the preferences read, an open confirmation, the toast) belongs to one
 * account. The key starts it clean, and reads them again, when the account changes.
 */
export default function NotificationPreferencesPage() {
  const { user } = useAuth();
  return <PreferencesContent key={user?._id ?? null} />;
}
