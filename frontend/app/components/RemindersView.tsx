'use client';

import NotificationsOutlined from '@mui/icons-material/NotificationsOutlined';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Skeleton from '@mui/material/Skeleton';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import Typography from '@mui/material/Typography';
import { visuallyHidden } from '@mui/utils';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import { isUpcoming, useReminders, type Reminder } from '@/app/contexts/RemindersContext';
import { formatDateTime } from '@/lib/dates';
import ConfirmDialog from './patterns/ConfirmDialog';
import DateText from './patterns/DateText';
import EmptyState from './patterns/EmptyState';
import ErrorState from './patterns/ErrorState';
import PageHeader from './patterns/PageHeader';
import Toast from './patterns/Toast';
import ReminderDialog from './reminders/ReminderDialog';
import ReminderEmailsOffWarning from './reminders/ReminderEmailsOffWarning';
import ReminderRow from './reminders/ReminderRow';
import { useApiErrorMessage } from '@/lib/api-error';
import PreferencesLink from './notifications/PreferencesLink';

type TabName = 'scheduled' | 'history';

function CountPill({ value }: { value: number }) {
  return (
    <Box
      component="span"
      sx={(theme) => ({
        ml: 0.5,
        px: 1,
        borderRadius: `${theme.shape.pillRadius}px`,
        bgcolor: 'background.muted',
        color: 'text.primary',
        fontVariantNumeric: 'tabular-nums',
      })}
    >
      {value}
    </Box>
  );
}

// BR-007-20: the history is ordered by the moment its row shows: when it was sent, else its planned time
const shownTime = (reminder: Reminder) => Date.parse(reminder.sentAt ?? reminder.sendAt);
const byTime = (a: Reminder, b: Reminder) => Date.parse(a.sendAt) - Date.parse(b.sendAt);

function RemindersContent() {
  const t = useTranslations('reminders');
  const tLoadFailed = useTranslations('loadFailed.reminders');
  const tDate = useTranslations('patterns.dateText');
  const apiErrorMessage = useApiErrorMessage();
  const { reminders, loading, loadFailed, deleteReminder, refreshReminders } = useReminders();
  const tabsId = useId();
  const [tab, setTab] = useState<TabName>('scheduled');
  const [editing, setEditing] = useState<Reminder | null>(null);
  const [deleting, setDeleting] = useState<Reminder | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  // SPEC-008 (frame F5e): the edit form can turn reminder e-mails on; its closing re-reads them
  const [formsClosed, setFormsClosed] = useState(0);
  // DS-21: when a deleted row takes focus with it, the next row's heading (else the previous one's,
  // else the page's h1) gets it, once the list no longer holds the row
  const headings = useRef(new Map<string, HTMLHeadingElement>());
  const titleRef = useRef<HTMLHeadingElement>(null);
  const focusAfterDelete = useRef<string | 'title' | null>(null);
  useEffect(() => {
    const wanted = focusAfterDelete.current;
    if (wanted === null) return;
    focusAfterDelete.current = null;
    (wanted === 'title' ? titleRef.current : headings.current.get(wanted))?.focus();
  });

  if (loadFailed) {
    return (
      <>
        <PageHeader title={t('title')} />
        <ErrorState
          title={tLoadFailed('title')}
          message={tLoadFailed('message')}
          onRetry={() => void refreshReminders()}
        />
      </>
    );
  }

  // DS-19: the h1 is for screen readers while the places of the tabs and rows are held by skeletons
  if (loading) {
    return (
      <>
        <Typography variant="h1" component="h1" sx={visuallyHidden}>
          {t('title')}
        </Typography>
        <Box aria-hidden sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          <Skeleton variant="rounded" height={36} width={200} />
          <Skeleton variant="rounded" height={20} width={420} sx={{ maxWidth: '100%' }} />
        </Box>
        <Box
          role="status"
          aria-busy="true"
          aria-label={t('loading')}
          sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}
        >
          <Skeleton variant="rounded" height={44} width={280} sx={{ maxWidth: '100%' }} />
          {[1, 2, 3].map((n) => (
            <Skeleton key={n} variant="rounded" height={132} />
          ))}
        </Box>
      </>
    );
  }

  const scheduled = reminders.filter(isUpcoming).sort(byTime);
  const history = reminders
    .filter((reminder) => !isUpcoming(reminder))
    .sort((a, b) => shownTime(b) - shownTime(a));
  const shown = tab === 'scheduled' ? scheduled : history;
  // one being sent is left to its delivery; only these are cancelled at their send time
  const waiting = scheduled.filter((reminder) => reminder.state === 'SCHEDULED').length;

  // BR-007-17: the confirmation repeats the send time, in Brasília time (DS-29, BR-003-23)
  const sendTime = (reminder: Reminder) =>
    `${formatDateTime(reminder.sendAt)}${tDate('timeZoneMarker')}`;

  const remove = async () => {
    if (deleting === null) return;
    setBusy(true);
    setFailure(null);
    try {
      const done = await deleteReminder(deleting._id);
      if (done) {
        const at = shown.findIndex((reminder) => reminder._id === deleting._id);
        const neighbour = shown[at + 1] ?? shown[at - 1];
        focusAfterDelete.current = neighbour?._id ?? 'title';
        setToast(t('deleted'));
        setDeleting(null);
      }
    } catch (error: unknown) {
      setFailure(apiErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const tabId = (name: TabName) => `${tabsId}-tab-${name}`;
  const panelId = `${tabsId}-panel`;

  return (
    <>
      <PageHeader
        title={t('title')}
        // SPEC-008 BR-008-02: the phrase is the way to the page that sets the notices
        summary={t.rich('summary', {
          preferences: (chunks) => <PreferencesLink>{chunks}</PreferencesLink>,
        })}
        titleRef={titleRef}
      />
      {waiting > 0 ? (
        <ReminderEmailsOffWarning
          count={waiting}
          version={formsClosed}
          onTurnedOn={() => titleRef.current?.focus()}
        />
      ) : null}
      <Tabs
        value={tab}
        onChange={(_event, value: TabName) => setTab(value)}
        aria-label={t('tabsLabel')}
        variant="scrollable"
        allowScrollButtonsMobile
      >
        <Tab
          value="scheduled"
          id={tabId('scheduled')}
          aria-controls={panelId}
          // one box, so the count stays beside the name (a Tab stacks its label's parts)
          label={
            <span>
              {t.rich('tabs.scheduled', { count: () => <CountPill value={scheduled.length} /> })}
            </span>
          }
        />
        <Tab
          value="history"
          id={tabId('history')}
          aria-controls={panelId}
          label={
            <span>
              {t.rich('tabs.history', { count: () => <CountPill value={history.length} /> })}
            </span>
          }
        />
      </Tabs>
      <Box role="tabpanel" id={panelId} aria-labelledby={tabId(tab)}>
        {shown.length === 0 ? (
          tab === 'scheduled' ? (
            <EmptyState
              icon={NotificationsOutlined}
              title={t('empty.scheduled.title')}
              description={t('empty.scheduled.description')}
              actions={
                <Button component={Link} href="/search" variant="outlined">
                  {t('empty.scheduled.action')}
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={NotificationsOutlined}
              title={t('empty.history.title')}
              description={t('empty.history.description')}
            />
          )
        ) : (
          <Box
            component="ul"
            aria-label={t(`lists.${tab}`)}
            sx={{ listStyle: 'none', m: 0, p: 0, display: 'flex', flexDirection: 'column', gap: 2 }}
          >
            {shown.map((reminder) => (
              <li key={reminder._id}>
                <ReminderRow
                  reminder={reminder}
                  headingRef={(element) => {
                    if (element) headings.current.set(reminder._id, element);
                    else headings.current.delete(reminder._id);
                  }}
                  onEdit={reminder.state === 'SCHEDULED' ? setEditing : undefined}
                  onDelete={
                    reminder.state === 'SCHEDULED'
                      ? (target) => {
                          setFailure(null);
                          setDeleting(target);
                        }
                      : undefined
                  }
                />
              </li>
            ))}
          </Box>
        )}
      </Box>

      {editing === null ? null : (
        <ReminderDialog
          mode="edit"
          reminder={editing}
          onClose={() => {
            setEditing(null);
            setFormsClosed((current) => current + 1);
          }}
          onSaved={(saved) => setToast(t('updated', { date: sendTime(saved) }))}
        />
      )}
      {deleting === null ? null : (
        <ConfirmDialog
          open
          title={t('deleteDialog.title')}
          description={
            deleting.roundLabel === null
              ? t.rich('deleteDialog.descriptionNoRound', {
                  date: () => <DateText value={deleting.sendAt} withTime />,
                  property: deleting.auction.title || deleting.auctionCode,
                })
              : t.rich('deleteDialog.description', {
                  date: () => <DateText value={deleting.sendAt} withTime />,
                  round: deleting.roundLabel,
                  property: deleting.auction.title || deleting.auctionCode,
                })
          }
          confirmLabel={t('deleteDialog.confirm')}
          busy={busy}
          busyLabel={t('deleteDialog.deleting')}
          error={failure}
          onConfirm={() => void remove()}
          onClose={() => setDeleting(null)}
        />
      )}
      <Toast message={toast} onClose={() => setToast(null)} />
    </>
  );
}

/**
 * SPEC-007 BR-007-17 to BR-007-22 (owner decision P1-B, frames s7, s8, s10 to s13): "Lembretes",
 * the reminders of the account in two tabs. "Agendados" is what is still to be sent, the nearest
 * send time first; "Histórico" is what was sent, failed or was cancelled, the most recent first,
 * read only. Each tab's label carries its count, and the tabs show once the counts are known.
 * "Editar antecedência" opens the dialog of the lead time; "Excluir" confirms first (DS-27). The
 * view owns the page's one h1 in every state (DS-15).
 */
export default function RemindersView() {
  // SC-02: what the page holds (the toast, an open dialog, the chosen tab) belongs to one account.
  // The key starts it clean when the account changes.
  const { accountKey } = useReminders();
  return <RemindersContent key={accountKey} />;
}
