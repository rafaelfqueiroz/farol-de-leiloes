'use client';

import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef } from 'react';
import BusyButton from '@/app/components/patterns/BusyButton';
import InlineAlert from '@/app/components/patterns/InlineAlert';
import { useReminderEmails } from './use-reminder-emails';

interface ReminderEmailsOffWarningProps {
  /** The reminders waiting to be sent: at least one. */
  count: number;
  /** Read the preference again when this changes (a form of this page may have turned it on). */
  version: number;
  /** The warning is leaving because its button turned them on: where the focus goes. */
  onTurnedOn: () => void;
}

/**
 * SPEC-008 BR-008-12, choice 14 A (frame F5e): reminder e-mails off with reminders still scheduled,
 * as a one-click unsubscribe leaves them: how many will be cancelled at their send time, and the
 * button that turns the e-mails on. Nothing while they are on.
 */
export default function ReminderEmailsOffWarning({
  count,
  version,
  onTurnedOn,
}: ReminderEmailsOffWarningProps) {
  const t = useTranslations('reminders');
  const tOff = useTranslations('reminders.dialog.emailsOff');
  const tPreferences = useTranslations('notifications.preferences');
  const titleId = useId();
  const textId = useId();
  const { emails, failure, turnOn } = useReminderEmails(version);
  const pressed = useRef(false);

  useEffect(() => {
    if (emails !== 'turnedOn' || !pressed.current) return;
    pressed.current = false;
    onTurnedOn();
  }, [emails, onTurnedOn]);

  if (emails !== 'off' && emails !== 'turningOn') return null;
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <InlineAlert
        severity="warning"
        role="status"
        action={
          <BusyButton
            variant="outlined"
            fullWidth
            aria-describedby={`${titleId} ${textId}`}
            busy={emails === 'turningOn'}
            busyLabel={tOff('turningOn')}
            onClick={() => {
              pressed.current = true;
              void turnOn();
            }}
          >
            {tOff('turnOn')}
          </BusyButton>
        }
      >
        <Typography id={titleId} variant="h6" component="p">
          {tOff.rich('title', {
            nowrap: (chunks) => (
              <Box component="span" sx={{ whiteSpace: 'nowrap' }}>
                {chunks}
              </Box>
            ),
          })}
        </Typography>
        <Typography id={textId} variant="body2">
          {t('emailsOffScheduled', { count })}
        </Typography>
      </InlineAlert>
      {failure ? (
        <InlineAlert severity="error" role="alert">
          {failure === 'tooMany' ? tPreferences('tooManyChanges') : tOff('failed')}
        </InlineAlert>
      ) : null}
    </Box>
  );
}
