'use client';

import CheckOutlined from '@mui/icons-material/CheckOutlined';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { useTranslations } from 'next-intl';
import { useId, type Ref } from 'react';
import BusyButton from '@/app/components/patterns/BusyButton';
import InlineAlert from '@/app/components/patterns/InlineAlert';
import { useBringIntoView } from '@/app/components/patterns/use-bring-into-view';
import type { ReminderEmails, TurnOnFailure } from './use-reminder-emails';

interface ReminderEmailsNoticeProps {
  emails: ReminderEmails;
  failure: TurnOnFailure | null;
  onTurnOn: () => void;
  /** The button, for the form to decide whether it takes the focus. */
  buttonRef: Ref<HTMLButtonElement>;
  /** The whole notice while it asks, for the form to bring into view after a refused create. */
  noticeRef: Ref<HTMLDivElement>;
}

/**
 * SPEC-008 BR-008-06 (frames F4c and F4d, states 7 to 9): what the reminder form says while the
 * reminder e-mails are off, the button that turns them on, and how that went. Nothing while they are
 * on.
 */
export default function ReminderEmailsNotice({
  emails,
  failure,
  onTurnOn,
  buttonRef,
  noticeRef,
}: ReminderEmailsNoticeProps) {
  const t = useTranslations('reminders.dialog.emailsOff');
  const tPreferences = useTranslations('notifications.preferences');
  const titleId = useId();
  const textId = useId();
  const failureRef = useBringIntoView<HTMLDivElement>(failure);

  if (emails === 'turnedOn') {
    return (
      <InlineAlert severity="success" role="status" icon={<CheckOutlined aria-hidden />}>
        {t('turnedOn')}
      </InlineAlert>
    );
  }
  if (emails !== 'off' && emails !== 'turningOn') return null;
  return (
    <Box
      ref={noticeRef}
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
        scrollMargin: (theme) => theme.spacing(2),
      }}
    >
      <InlineAlert
        severity="warning"
        role={failure ? 'status' : 'note'}
        action={
          <BusyButton
            variant="outlined"
            fullWidth
            ref={buttonRef}
            aria-describedby={`${titleId} ${textId}`}
            busy={emails === 'turningOn'}
            busyLabel={t('turningOn')}
            onClick={onTurnOn}
          >
            {t('turnOn')}
          </BusyButton>
        }
      >
        {/* the frame's 14 px title and line, "e-mail" never broken at its hyphen */}
        <Typography id={titleId} variant="h6" component="p">
          {t.rich('title', {
            nowrap: (chunks) => (
              <Box component="span" sx={{ whiteSpace: 'nowrap' }}>
                {chunks}
              </Box>
            ),
          })}
        </Typography>
        <Typography id={textId} variant="body2">
          {t('text')}
        </Typography>
      </InlineAlert>
      {failure ? (
        <Box ref={failureRef} sx={{ scrollMargin: (theme) => theme.spacing(2) }}>
          <InlineAlert severity="error" role="alert">
            {failure === 'tooMany' ? tPreferences('tooManyChanges') : t('failed')}
          </InlineAlert>
        </Box>
      ) : null}
    </Box>
  );
}
