'use client';

import CloseOutlined from '@mui/icons-material/CloseOutlined';
import InfoOutlined from '@mui/icons-material/InfoOutlined';
import Alert from '@mui/material/Alert';
import AlertTitle from '@mui/material/AlertTitle';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import Typography from '@mui/material/Typography';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, type ReactNode } from 'react';
import DateText from '@/app/components/patterns/DateText';
import { weekdayOf } from '@/lib/dates';
import {
  brasiliaDay,
  type MaintenanceSnapshot,
  type MaintenanceWindowView,
} from '@/lib/maintenance';
import { useDismissedWindows } from './use-dismissed-windows';
import { useMaintenanceSnapshot } from './use-maintenance-snapshot';

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

/** `sáb., 21/11/2026`, the Brasília day of an instant (BR-003-23, DS-29). */
function Day({ value }: { value: string }) {
  const t = useTranslations('maintenance.banner');
  const tWeekday = useTranslations('adminImports.weekdayShort');
  const weekday = tWeekday(WEEKDAYS[weekdayOf(brasiliaDay(value))] ?? 'sun');
  return t.rich('day', { weekday, date: () => <DateText value={value} /> });
}

/** `HH:mm`; a time that ends a statement carries "(horário de Brasília)". */
function Time({ value, marked = false }: { value: string; marked?: boolean }) {
  return <DateText value={value} timeOnly zoneMarker={marked} />;
}

function DayAndTime({ value, marked = false }: { value: string; marked?: boolean }) {
  const t = useTranslations('maintenance.banner');
  return t.rich('dayAndTime', {
    day: () => <Day value={value} />,
    time: () => <Time value={value} marked={marked} />,
  });
}

const sameDay = (window: MaintenanceWindowView) =>
  brasiliaDay(window.startsAt) === brasiliaDay(window.endsAt);

/** When one window starts and ends, with both dates when it crosses midnight. */
function Period({ window }: { window: MaintenanceWindowView }) {
  const t = useTranslations('maintenance.banner');
  return sameDay(window)
    ? t.rich('sameDay', {
        day: () => <Day value={window.startsAt} />,
        from: () => <Time value={window.startsAt} />,
        to: () => <Time value={window.endsAt} marked />,
      })
    : t.rich('acrossDays', {
        start: () => <DayAndTime value={window.startsAt} />,
        end: () => <DayAndTime value={window.endsAt} marked />,
      });
}

function PeriodList({ windows }: { windows: MaintenanceWindowView[] }) {
  return (
    <Box component="ul" sx={{ my: 0.25, pl: 2.25 }}>
      {windows.map((window) => (
        <li key={window.id}>
          <Period window={window} />
        </li>
      ))}
    </Box>
  );
}

const kindOf = (windows: MaintenanceWindowView[]) =>
  // BR-003-03: "programada" only when every window shown was announced 48 h or more ahead
  windows.every((window) => window.announcedInTime) ? 'scheduled' : 'expected';

function UpcomingMessage({ windows }: { windows: MaintenanceWindowView[] }) {
  const t = useTranslations('maintenance.banner');
  const [first] = windows;
  if (windows.length === 1 && first) {
    return t.rich(sameDay(first) ? 'single' : 'singleAcrossDays', {
      window: () => <Period window={first} />,
    });
  }
  return (
    <>
      <PeriodList windows={windows} />
      <div>{t('unavailableMany')}</div>
    </>
  );
}

function InProgressMessage({
  current,
  upcoming,
  today,
}: {
  current: MaintenanceWindowView[];
  upcoming: MaintenanceWindowView[];
  today: string;
}) {
  const t = useTranslations('maintenance.banner');
  // windows that overlap end when the last of them does
  const end = current.reduce((latest, window) =>
    Date.parse(window.endsAt) > Date.parse(latest.endsAt) ? window : latest,
  ).endsAt;
  return (
    <>
      <div>
        {t.rich('expectedEnd', {
          end: () =>
            brasiliaDay(end) === today ? (
              <Time value={end} marked />
            ) : (
              <DayAndTime value={end} marked />
            ),
        })}
      </div>
      {upcoming.length > 0 && (
        <Box sx={{ mt: 1 }}>
          <div>{t('next', { count: upcoming.length })}</div>
          <PeriodList windows={upcoming} />
        </Box>
      )}
    </>
  );
}

/** The notice's place: `PageShell`'s width and gutters, above the page (#3, DS-30). */
function Slot({ children }: { children: ReactNode }) {
  return (
    <Box
      sx={{
        width: '100%',
        maxWidth: (theme) => theme.layout.containerWidth,
        mx: 'auto',
        px: { xs: 2, sm: 3 },
        pt: { xs: 2, sm: 3 },
      }}
    >
      {children}
    </Box>
  );
}

export interface MaintenanceBannerProps {
  /** What the server read for this page; `null` when it could not, omitted when it did not try. */
  initial?: MaintenanceSnapshot | null;
}

/**
 * SPEC-003 BR-003-03 (#3, approved frame DS-30): the maintenance announced in the product, at the
 * top of the shell's content. It renders nothing, and takes no space, when there is nothing to
 * announce or it cannot be read. The state is always in words, never colour alone (BR-003-15), and
 * every time of day is Brasília's (BR-003-23). Closing it leaves one line behind for the session;
 * a window in progress cannot be closed.
 */
export default function MaintenanceBanner({ initial }: MaintenanceBannerProps) {
  const t = useTranslations('maintenance.banner');
  const snapshot = useMaintenanceSnapshot(initial);
  const { dismissed, dismiss, restore } = useDismissedWindows();
  const windows = snapshot?.windows ?? [];
  const current = windows.filter((window) => window.inProgress);
  const upcoming = windows.filter((window) => !window.inProgress);
  // a window not closed yet opens the notice again
  const closed =
    current.length === 0 &&
    upcoming.length > 0 &&
    upcoming.every((window) => dismissed.has(window.id));

  // DS-21: the control that was used goes away, so focus moves to the one that undoes it. A window
  // under way has no control: the notice takes the focus then, also when a check removes the
  // control that held it. Otherwise a check or a page load never takes focus.
  const showRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const moveFocus = useRef(false);
  // React reports no blur for an element it removes, so this stays true when that happens
  const controlFocused = useRef(false);
  const trackFocus = {
    onFocus: () => {
      controlFocused.current = true;
    },
    onBlur: () => {
      controlFocused.current = false;
    },
  };
  useEffect(() => {
    const lost = controlFocused.current && document.activeElement === document.body;
    if (!moveFocus.current && !lost) return;
    moveFocus.current = false;
    controlFocused.current = false;
    const control = (closed ? showRef : closeRef).current;
    (control ?? noticeRef.current)?.focus();
  });

  const [next] = upcoming;
  if (!snapshot || windows.length === 0) return null;
  const ids = upcoming.map((window) => window.id);

  if (closed && next) {
    return (
      <Slot>
        <Box
          role="status"
          sx={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            columnGap: 1,
            minHeight: (theme) => theme.spacing(5.5),
            color: 'text.secondary',
          }}
        >
          {/* the icon stays with its sentence; only "Ver aviso" moves to another line */}
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
            <InfoOutlined
              aria-hidden
              sx={{ flexShrink: 0, fontSize: (theme) => theme.spacing(2.25) }}
            />
            <Typography variant="body2" sx={{ minWidth: 0 }}>
              {t.rich(`closed.${kindOf(upcoming)}`, {
                count: upcoming.length,
                day: () => <Day value={next.startsAt} />,
              })}
            </Typography>
          </Box>
          <Button
            ref={showRef}
            {...trackFocus}
            variant="text"
            onClick={() => {
              moveFocus.current = true;
              restore(ids);
            }}
            sx={{ textDecoration: 'underline', '&:hover': { textDecoration: 'underline' } }}
          >
            {t('show')}
          </Button>
        </Box>
      </Slot>
    );
  }

  const inProgress = current.length > 0;
  const severity = inProgress ? 'warning' : 'info';
  return (
    <Slot>
      <Alert
        ref={noticeRef}
        tabIndex={-1}
        severity={severity}
        variant="standard"
        // polite: nothing the visitor did failed
        role="status"
        action={
          inProgress ? undefined : (
            <IconButton
              ref={closeRef}
              {...trackFocus}
              color="inherit"
              aria-label={t('close')}
              onClick={() => {
                moveFocus.current = true;
                dismiss(ids);
              }}
            >
              <CloseOutlined fontSize="small" />
            </IconButton>
          )
        }
        // the approved frame's colours and corners, on this notice only
        slotProps={{ icon: { sx: { opacity: 1 } } }}
        sx={(theme) => ({
          bgcolor: `${severity}.soft`,
          color: 'text.primary',
          borderRadius: `${theme.shape.panelRadius}px`,
          '& .MuiAlert-icon': { color: `${severity}.main` },
          // DS-21: the notice takes focus when it has no control to give it to
          '&:focus-visible': {
            outline: 2,
            outlineStyle: 'solid',
            outlineColor: theme.vars?.palette.focus,
            outlineOffset: 2,
          },
          '& .MuiAlert-message': { flex: 1, minWidth: 0 },
          // the 44px target sits in the corner without making the notice taller (DS-16)
          '& .MuiAlert-action': { pt: 0, mt: -0.25, mr: -1 },
        })}
      >
        {/* 14px/600 is the h6 variant (DS-11); it styles the text and adds no heading */}
        <AlertTitle sx={{ typography: 'h6', mt: 0, mb: 0.25 }}>
          {inProgress
            ? t('title.inProgress')
            : t(`title.${kindOf(upcoming)}`, { count: upcoming.length })}
        </AlertTitle>
        {inProgress ? (
          <InProgressMessage
            current={current}
            upcoming={upcoming}
            today={brasiliaDay(snapshot.checkedAt)}
          />
        ) : (
          <UpcomingMessage windows={upcoming} />
        )}
      </Alert>
    </Slot>
  );
}
