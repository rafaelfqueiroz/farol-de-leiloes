'use client';

import ScheduleOutlined from '@mui/icons-material/ScheduleOutlined';
import MailOutlined from '@mui/icons-material/MailOutlined';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import FormControl from '@mui/material/FormControl';
import FormHelperText from '@mui/material/FormHelperText';
import FormLabel from '@mui/material/FormLabel';
import RadioGroup from '@mui/material/RadioGroup';
import Typography from '@mui/material/Typography';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import BusyButton from '@/app/components/patterns/BusyButton';
import DateText from '@/app/components/patterns/DateText';
import InlineAlert from '@/app/components/patterns/InlineAlert';
import { useBringIntoView } from '@/app/components/patterns/use-bring-into-view';
import PreferencesLink from '@/app/components/notifications/PreferencesLink';
import RadioOptionCard from '@/app/components/patterns/RadioOptionCard';
import { useReminders, type Reminder } from '@/app/contexts/RemindersContext';
import { ApiError, useApiErrorMessage } from '@/lib/api-error';
import { tryParseInstant } from '@/lib/dates';
import {
  MINUTES_PER_UNIT,
  isSendTimePast,
  leadMinutesOf,
  leadParts,
  sendAtOf,
  type LeadUnit,
} from '@/lib/reminder-schedule';
import LeadTimeField from './LeadTimeField';
import ReminderEmailsNotice from './ReminderEmailsNotice';
import { useLeadLabel } from './use-lead-label';
import { useReminderEmails } from './use-reminder-emails';

/** One date of a property a reminder can be for: its round label and the instant it ends. */
export interface ReminderDateOption {
  label: string;
  date: string;
}

interface DialogCallbacks {
  onClose: () => void;
  /** The reminder the API answered with, so the caller can say when it will be sent. */
  onSaved: (reminder: Reminder) => void;
}

export type ReminderDialogProps = DialogCallbacks &
  (
    | {
        mode: 'create';
        auctionCode: string;
        propertyTitle: string;
        /** The property's dates; those already past are not offered. */
        rounds: readonly ReminderDateOption[];
      }
    | {
        /** BR-007-20: a scheduled reminder keeps its date; only the lead time changes. */
        mode: 'edit';
        reminder: Reminder;
      }
  );

/** A day before the date if that is still ahead, else an hour before: the dialog never opens refused. */
function defaultLead(dateAt: string | null, now: Date): { amount: string; unit: LeadUnit } {
  const day = { amount: '1', unit: 'days' as const };
  if (dateAt === null) return day;
  return isSendTimePast(sendAtOf(dateAt, MINUTES_PER_UNIT.days), now)
    ? { amount: '1', unit: 'hours' }
    : day;
}

/**
 * SPEC-007 BR-007-13 to BR-007-16, BR-007-20, DL-007-05, DL-007-06 (frames s1 to s5 and s9): one
 * dialog for creating a reminder (a date of the property, then how long before) and for changing
 * the lead time of a scheduled one (the date shown, not editable). The send time is computed here,
 * on instants and shown in Brasília time, for the person to read (AR-22, AR-23); the API recomputes
 * it and is the authority, so each refusal it gives has its place: a repeated reminder at the top,
 * a past send time under the lead time, the rest as an alert. Mounted only while open, so every
 * opening starts a fresh draft. The dates offered are those ahead when it opened and stay offered:
 * one the person chose that passes meanwhile is refused with the past-time message, not dropped.
 *
 * SPEC-008 BR-008-06 (frames F4c and F4d): while the account's reminder e-mails are off the form
 * says so and offers to turn them on; a reminder is created only after that. A lead time may still
 * be changed.
 */
function ReminderForm(props: ReminderDialogProps) {
  const { onClose, onSaved } = props;
  const t = useTranslations('reminders.dialog');
  const tCommon = useTranslations('common');
  const apiErrorMessage = useApiErrorMessage();
  const lead = useLeadLabel();
  const { createReminder, updateReminder } = useReminders();
  const titleId = useId();
  const datesId = useId();

  // the clock the send time is judged by; read at opening, again when the person submits
  const [clock, setClock] = useState(() => new Date());
  // BR-007-14, DS-19: the dates offered are those ahead at opening; they are not recomputed, so a
  // chosen date that passes while the dialog is open stays chosen and the form says why it is refused
  const [options] = useState(() =>
    props.mode === 'create'
      ? props.rounds
          .filter((round) => (tryParseInstant(round.date)?.getTime() ?? 0) > clock.getTime())
          .sort((a, b) => a.date.localeCompare(b.date))
      : [],
  );
  const [roundLabel, setRoundLabel] = useState(
    props.mode === 'create' ? (options[0]?.label ?? '') : (props.reminder.roundLabel ?? ''),
  );
  const dateAt =
    props.mode === 'edit'
      ? props.reminder.dateAt
      : (options.find((option) => option.label === roundLabel)?.date ?? null);

  const [initialLead] = useState(() =>
    props.mode === 'edit'
      ? (() => {
          const parts = leadParts(props.reminder.leadMinutes ?? 0);
          return { amount: String(parts.amount), unit: parts.unit };
        })()
      : defaultLead(dateAt, clock),
  );
  const [amount, setAmount] = useState(initialLead.amount);
  const [unit, setUnit] = useState<LeadUnit>(initialLead.unit);
  const [failure, setFailure] = useState<string | null>(null);
  // the API said the send time is not in the future (REMINDER_DATE_IN_PAST)
  const [refusedAsPast, setRefusedAsPast] = useState(false);
  const [busy, setBusy] = useState(false);
  const { emails, failure: turnOnFailure, refusals, markOff, turnOn } = useReminderEmails();
  const turningOn = emails === 'turningOn';
  // the errors stand above the action that brings them, out of sight in a scrolled dialog
  const failureRef = useBringIntoView<HTMLDivElement>(failure);
  // the form is held while they are turned on; off, nothing is created, though a scheduled
  // reminder's lead time may still change
  const blocked = turningOn || (props.mode === 'create' && emails === 'off');
  const formRef = useRef<HTMLFormElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const turnOnRef = useRef<HTMLButtonElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  // whether the person has used the form: until then its focus is still the form's to place
  const used = useRef(false);
  const markUsed = () => {
    used.current = true;
  };
  // the refusals of the person's own "Criar lembrete" that the effect below has answered
  const answeredRefusals = useRef(0);
  // DS-21 (frames F4c and F4d). When the notice appears, its button takes the focus from a form
  // nobody has used (nothing in it focused, or the first date, where it opened), or after a refused
  // create; never from a person at work in it. Once on, the focus goes to the form's own action, and
  // to the lead time when that action is off (a lead time not changed yet).
  useEffect(() => {
    if (emails === 'off') {
      // the API has just turned the person's own "Criar lembrete" off
      const refused = refusals > answeredRefusals.current;
      answeredRefusals.current = refusals;
      const form = formRef.current;
      const active = document.activeElement;
      const asOpened =
        !form?.contains(active) || active === form.querySelector('input[type="radio"]');
      if (refused || (!used.current && asOpened)) turnOnRef.current?.focus();
      // the focus brings only the button into view; the words above it say why nothing was created
      if (refused) noticeRef.current?.scrollIntoView?.({ block: 'nearest' });
    } else if (emails === 'turnedOn') {
      const submit = submitRef.current;
      (submit?.disabled === false ? submit : amountRef.current)?.focus();
    }
  }, [emails, refusals]);

  const minutes = leadMinutesOf(amount, unit);
  const sendAt = minutes !== null && dateAt !== null ? sendAtOf(dateAt, minutes) : null;
  const past = refusedAsPast || (sendAt !== null && isSendTimePast(sendAt, clock));
  const leadError =
    minutes === null
      ? /^\s*\d+\s*$/.test(amount)
        ? t('tooLong')
        : t('invalid')
      : past
        ? apiErrorMessage(new ApiError('REMINDER_DATE_IN_PAST'))
        : null;
  const unchanged = props.mode === 'edit' && minutes === props.reminder.leadMinutes;
  const cannotSubmit = dateAt === null || minutes === null || past || unchanged || blocked;

  const changeLead = (nextAmount: string, nextUnit: LeadUnit) => {
    setAmount(nextAmount);
    setUnit(nextUnit);
    setFailure(null);
    setRefusedAsPast(false);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (cannotSubmit || busy) return;
    const now = new Date();
    setClock(now);
    // time passed since the dialog opened: the error shows, nothing is sent
    if (sendAt !== null && isSendTimePast(sendAt, now)) return;
    setBusy(true);
    setFailure(null);
    try {
      const saved =
        props.mode === 'create'
          ? await createReminder({
              auctionCode: props.auctionCode,
              roundLabel,
              leadMinutes: minutes,
            })
          : await updateReminder(props.reminder._id, { leadMinutes: minutes });
      // null: nobody is signed in any more; the context has sent the visitor to the login
      if (saved !== null) {
        onSaved(saved);
        onClose();
      }
    } catch (error: unknown) {
      if (error instanceof ApiError && error.code === 'REMINDER_DATE_IN_PAST') {
        setRefusedAsPast(true);
      } else if (error instanceof ApiError && error.code === 'REMINDER_EMAILS_OFF') {
        // turned off since the form opened: the notice says so and offers to turn them on
        markOff();
      } else if (error instanceof ApiError && error.code === 'REMINDER_DUPLICATE') {
        setFailure(t('duplicate', { round: roundLabel, lead: lead.before(minutes) }));
      } else {
        setFailure(apiErrorMessage(error));
      }
    } finally {
      setBusy(false);
    }
  };

  const close = () => {
    if (!busy && !turningOn) onClose();
  };

  const creating = props.mode === 'create';
  return (
    <Dialog open onClose={close} maxWidth="sm" fullWidth aria-labelledby={titleId}>
      <form
        ref={formRef}
        onSubmit={(event) => void submit(event)}
        onKeyDownCapture={markUsed}
        onPointerDownCapture={markUsed}
        noValidate
      >
        <DialogTitle id={titleId} variant="h4" component="h2">
          {creating ? t('createTitle') : t('editTitle')}
        </DialogTitle>
        <DialogContent>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5, pt: 0.5 }}>
            {failure ? (
              <Box ref={failureRef} sx={{ scrollMargin: (theme) => theme.spacing(2) }}>
                <InlineAlert severity="error" role="alert">
                  {failure}
                </InlineAlert>
              </Box>
            ) : null}
            <Typography variant="body2" sx={{ color: 'text.secondary' }}>
              {t('property', {
                title: creating
                  ? props.propertyTitle
                  : (props.reminder.auction.title ?? props.reminder.auctionCode),
                code: creating ? props.auctionCode : props.reminder.auctionCode,
              })}
            </Typography>

            <ReminderEmailsNotice
              emails={emails}
              failure={turnOnFailure}
              onTurnOn={() => void turnOn()}
              buttonRef={turnOnRef}
              noticeRef={noticeRef}
            />

            {creating ? (
              options.length === 0 ? (
                <InlineAlert severity="info">{t('noDate')}</InlineAlert>
              ) : (
                <FormControl component="fieldset" fullWidth>
                  <FormLabel component="legend" id={datesId} sx={{ mb: 1 }}>
                    {t('datesLegend')}
                  </FormLabel>
                  <RadioGroup
                    aria-labelledby={datesId}
                    value={roundLabel}
                    onChange={(event) => {
                      setRoundLabel(event.target.value);
                      setFailure(null);
                      setRefusedAsPast(false);
                    }}
                    sx={{ gap: 1 }}
                  >
                    {options.map((option, index) => (
                      <RadioOptionCard
                        key={option.label}
                        // eslint-disable-next-line jsx-a11y/no-autofocus -- focus moves to the first date when this modal dialog opens (DS-21)
                        autoFocus={index === 0}
                        value={option.label}
                        title={option.label}
                        description={<DateText value={option.date} withTime />}
                      />
                    ))}
                  </RadioGroup>
                  {options.length === 1 ? <FormHelperText>{t('onlyDate')}</FormHelperText> : null}
                </FormControl>
              )
            ) : (
              <Box>
                <Typography variant="subtitle2" component="p">
                  {t('fixedLegend')}
                </Typography>
                <Typography variant="body2" component="p">
                  {t.rich('fixedValue', {
                    strong: (chunks) => <strong>{chunks}</strong>,
                    round: props.reminder.roundLabel ?? '',
                    date: () => <DateText value={props.reminder.dateAt ?? ''} withTime />,
                  })}
                </Typography>
                <Typography variant="caption" component="p" sx={{ color: 'text.secondary' }}>
                  {t('fixedHint')}
                </Typography>
              </Box>
            )}

            <LeadTimeField
              amount={amount}
              unit={unit}
              onChange={changeLead}
              minutes={minutes}
              error={leadError}
              disabled={dateAt === null}
              amountRef={amountRef}
            />

            {/* announced politely whenever the date or the lead time changes it (DS-21) */}
            <Box
              aria-live="polite"
              sx={{ display: 'flex', gap: 1, alignItems: 'center', minHeight: 24 }}
            >
              {sendAt !== null && !past ? (
                <>
                  <ScheduleOutlined aria-hidden fontSize="small" />
                  <Typography variant="body2">
                    {t.rich('sendLine', { date: () => <DateText value={sendAt} withTime /> })}
                  </Typography>
                </>
              ) : null}
            </Box>

            {emails === 'off' || turningOn ? null : (
              <Box sx={{ display: 'flex', gap: 1, alignItems: 'flex-start' }}>
                <MailOutlined aria-hidden fontSize="small" sx={{ color: 'text.secondary' }} />
                <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                  {t.rich('delivery', {
                    preferences: (chunks) => <PreferencesLink>{chunks}</PreferencesLink>,
                  })}
                </Typography>
              </Box>
            )}
          </Box>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button variant="outlined" onClick={close} disabled={busy || turningOn}>
            {tCommon('cancel')}
          </Button>
          <BusyButton
            ref={submitRef}
            type="submit"
            variant="contained"
            busy={busy}
            busyLabel={creating ? t('creating') : t('saving')}
            disabled={cannotSubmit}
          >
            {creating ? t('create') : t('save')}
          </BusyButton>
        </DialogActions>
      </form>
    </Dialog>
  );
}

/**
 * SC-02: what the form holds (the draft, the account's reminder e-mails, a save under way) belongs
 * to one account. The key starts it clean, and reads the preference again, when the account changes.
 */
export default function ReminderDialog(props: ReminderDialogProps) {
  const { accountKey } = useReminders();
  return <ReminderForm key={accountKey} {...props} />;
}
