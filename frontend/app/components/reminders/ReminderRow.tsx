'use client';

import DeleteOutlined from '@mui/icons-material/DeleteOutlined';
import EditOutlined from '@mui/icons-material/EditOutlined';
import InfoOutlined from '@mui/icons-material/InfoOutlined';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import MuiLink from '@mui/material/Link';
import Typography from '@mui/material/Typography';
import NextLink from 'next/link';
import { useTranslations } from 'next-intl';
import { useId, type ReactNode, type Ref } from 'react';
import DateText from '@/app/components/patterns/DateText';
import StatusBadge, { type StatusBadgeProps } from '@/app/components/patterns/StatusBadge';
import type { Reminder, ReminderState } from '@/app/contexts/RemindersContext';
import { useLeadLabel } from './use-lead-label';

export interface ReminderRowProps {
  reminder: Reminder;
  /** Only given for a reminder the person may still change: a scheduled one (BR-007-20). */
  onEdit?: (reminder: Reminder) => void;
  onDelete?: (reminder: Reminder) => void;
  /** The property's heading, for the page to move focus to it when a neighbour row is deleted (DS-21). */
  headingRef?: Ref<HTMLHeadingElement>;
}

// DS-10: every state has its words; the tone only supports them
const BADGES: Record<ReminderState, StatusBadgeProps['status']> = {
  SCHEDULED: 'info',
  SENDING: 'info',
  SENT: 'done',
  FAILED: 'late',
  CANCELLED: 'cancelled',
};

/**
 * SPEC-007 BR-007-17 to BR-007-20 (frames s7, s8, the "ReminderRow"): the property (a link to its
 * page), the state in words, the date it is for, the lead time and the send time, with the note and
 * the reason when there are some. "Editar antecedência" and "Excluir" are named for the reminder
 * and keep their visible words inside that name (WCAG 2.5.3); they are 44 px (DS-16) and wrap on a
 * phone (DS-13). A reminder that predates dates has no date and no lead time to show.
 */
export default function ReminderRow({ reminder, onEdit, onDelete, headingRef }: ReminderRowProps) {
  const t = useTranslations('reminders');
  const lead = useLeadLabel();
  const headingId = useId();
  const { auction } = reminder;
  // an auction that left the base answers empty values (the DTO): the number is all that is left
  const known = auction.code !== '';
  const property = auction.title || t('propertyFallback', { code: reminder.auctionCode });
  const place = [auction.city, auction.state].filter(Boolean).join(', ');
  const name =
    reminder.roundLabel !== null && reminder.leadMinutes !== null
      ? t('row.name', {
          property,
          round: reminder.roundLabel,
          lead: lead.label(reminder.leadMinutes),
        })
      : t('row.nameNoRound', { property });

  const sendLabel =
    reminder.state === 'SENT'
      ? t('row.sentAt')
      : reminder.state === 'SCHEDULED' || reminder.state === 'SENDING'
        ? t('row.sendsAt')
        : t('row.plannedFor');
  const sendValue =
    reminder.state === 'SENT' ? (reminder.sentAt ?? reminder.sendAt) : reminder.sendAt;
  const why =
    reminder.state === 'FAILED'
      ? t('failed')
      : reminder.state === 'CANCELLED' && reminder.cancelReason !== null
        ? t(`cancelReason.${reminder.cancelReason}`)
        : null;
  // BR-007-20: the date does not change, so a reminder with none has no lead time to change either
  const changeable = reminder.dateAt !== null && reminder.leadMinutes !== null;

  const fact = (term: string, value: ReactNode) => (
    <Box sx={{ minWidth: 0 }}>
      <Typography component="dt" variant="caption" sx={{ color: 'text.secondary' }}>
        {term}
      </Typography>
      <Typography component="dd" variant="body2" sx={{ m: 0 }}>
        {value}
      </Typography>
    </Box>
  );

  return (
    <Card
      component="article"
      aria-labelledby={headingId}
      sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, p: 2, minWidth: 0 }}
    >
      <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, flexWrap: 'wrap' }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography
            id={headingId}
            ref={headingRef}
            tabIndex={-1}
            variant="h5"
            component="h2"
            sx={{ overflowWrap: 'anywhere' }}
          >
            {known ? (
              <MuiLink component={NextLink} href={`/auction/${encodeURIComponent(auction.code)}`}>
                {property}
              </MuiLink>
            ) : (
              property
            )}
          </Typography>
          {place ? (
            <Typography variant="body2" sx={{ color: 'text.secondary' }}>
              {place}
            </Typography>
          ) : null}
        </Box>
        <Box sx={{ flexShrink: 0 }}>
          <StatusBadge status={BADGES[reminder.state]} label={t(`state.${reminder.state}`)} />
        </Box>
      </Box>

      <Box
        component="dl"
        sx={{
          m: 0,
          display: 'grid',
          gap: 1.5,
          gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, minmax(0, auto))' },
          justifyContent: 'start',
          columnGap: { sm: 4 },
        }}
      >
        {reminder.roundLabel !== null && reminder.dateAt !== null
          ? fact(
              t('row.date'),
              t.rich('row.dateValue', {
                round: reminder.roundLabel,
                date: () => <DateText value={reminder.dateAt ?? ''} withTime />,
              }),
            )
          : null}
        {reminder.leadMinutes !== null
          ? fact(t('row.lead'), lead.label(reminder.leadMinutes))
          : null}
        {fact(sendLabel, <DateText value={sendValue} withTime />)}
      </Box>

      {reminder.description ? (
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'flex-start' }}>
          <InfoOutlined aria-hidden fontSize="small" sx={{ color: 'text.secondary' }} />
          <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
            {t('row.note', { text: reminder.description })}
          </Typography>
        </Box>
      ) : null}
      {why ? (
        <Typography variant="body2" sx={{ color: 'text.secondary' }}>
          {why}
        </Typography>
      ) : null}

      {onEdit || onDelete ? (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
          {onEdit && changeable ? (
            <Button
              variant="outlined"
              startIcon={<EditOutlined />}
              aria-label={t('actions.editLabel', { name })}
              onClick={() => onEdit(reminder)}
            >
              {t('actions.edit')}
            </Button>
          ) : null}
          {onDelete ? (
            <Button
              variant="outlined"
              color="destructive"
              startIcon={<DeleteOutlined />}
              aria-label={t('actions.deleteLabel', { name })}
              onClick={() => onDelete(reminder)}
            >
              {t('actions.delete')}
            </Button>
          ) : null}
        </Box>
      ) : null}
    </Card>
  );
}
