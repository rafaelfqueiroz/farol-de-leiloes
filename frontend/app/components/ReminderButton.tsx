'use client';

import NotificationsOutlined from '@mui/icons-material/NotificationsOutlined';
import Button from '@mui/material/Button';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import type { Reminder } from '../contexts/RemindersContext';
import { useAccountPrompt } from './account/AccountPrompt';
import Toast from './patterns/Toast';
import ReminderDialog, { type ReminderDateOption } from './reminders/ReminderDialog';
import { formatDateTime } from '@/lib/dates';

interface ReminderButtonProps {
  auctionCode: string;
  auctionTitle: string;
  /** The property's dates a reminder can be for (BR-007-13); the dialog offers those not yet past. */
  rounds: readonly ReminderDateOption[];
}

/**
 * SPEC-007 BR-007-13, BR-007-16, BR-007-17 (owner decision P5-A, frames s1 and s5): "Criar lembrete"
 * on the property page, the only place a reminder is created. It is always "Criar lembrete", never
 * "Gerenciar": a person may have several reminders for one property (other dates, other lead
 * times), and they are listed, changed and deleted on /reminders. A visitor is invited to sign in
 * and comes back to this page (SPEC-005 BR-005-02, BR-005-03). The dialog mounts only while open,
 * so each opening starts a fresh draft.
 */
export default function ReminderButton({ auctionCode, auctionTitle, rounds }: ReminderButtonProps) {
  const { isAuthenticated } = useAuth();
  const { show: showAccountPrompt, prompt: accountPrompt } = useAccountPrompt();
  const t = useTranslations('reminderButton');
  const tReminders = useTranslations('reminders');
  const tDate = useTranslations('patterns.dateText');
  const [open, setOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const created = (reminder: Reminder) => {
    // BR-007-17: the confirmation repeats the send time, in Brasília time (DS-29, BR-003-23)
    setToast(
      tReminders('created', {
        date: `${formatDateTime(reminder.sendAt)}${tDate('timeZoneMarker')}`,
      }),
    );
  };

  return (
    <>
      <Button
        variant="outlined"
        startIcon={<NotificationsOutlined />}
        onClick={() => (isAuthenticated ? setOpen(true) : showAccountPrompt('reminder'))}
      >
        {t('create')}
      </Button>
      {accountPrompt}
      {open ? (
        <ReminderDialog
          mode="create"
          auctionCode={auctionCode}
          propertyTitle={auctionTitle}
          rounds={rounds}
          onClose={() => setOpen(false)}
          onSaved={created}
        />
      ) : null}
      <Toast message={toast} onClose={() => setToast(null)} />
    </>
  );
}
