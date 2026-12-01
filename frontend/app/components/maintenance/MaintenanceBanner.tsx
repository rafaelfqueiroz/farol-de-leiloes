'use client';

import CloseOutlined from '@mui/icons-material/CloseOutlined';
import InfoOutlined from '@mui/icons-material/InfoOutlined';
import Alert from '@mui/material/Alert';
import AlertTitle from '@mui/material/AlertTitle';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import Typography from '@mui/material/Typography';
import { visuallyHidden } from '@mui/utils';
import { useTranslations } from 'next-intl';
import { Fragment, useEffect, useId, useRef, type FocusEvent, type ReactNode } from 'react';
import DateText from '@/app/components/patterns/DateText';
import { PAGE_WIDTH_ATTRIBUTE } from '@/app/components/patterns/PageShell';
import { weekdayOf } from '@/lib/dates';
import {
  brasiliaDay,
  kindOf,
  latestEnd,
  type MaintenanceSnapshot,
  type MaintenanceWindowView,
} from '@/lib/maintenance';
import { useAnnouncement, type Announcement } from './use-announcement';
import { useDismissedWindows } from './use-dismissed-windows';
import { useMaintenanceSnapshot } from './use-maintenance-snapshot';

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

/** `sáb., 21/11/2026`, the Brasília day of an instant (BR-003-23, DS-29). */
function Day({ value }: { value: string }) {
  const t = useTranslations('maintenance.banner');
  const tWeekday = useTranslations('common.weekdayShort');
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

/** The expected end of what is under way: the time alone when it is today in Brasília. */
function ExpectedEnd({ end, today }: { end: string; today: string }) {
  const t = useTranslations('maintenance.banner');
  return t.rich('expectedEnd', {
    end: () =>
      brasiliaDay(end) === today ? <Time value={end} marked /> : <DayAndTime value={end} marked />,
  });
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
  return (
    <>
      <div>
        <ExpectedEnd end={latestEnd(current)} today={today} />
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

/** The sentences the announcer holds: a title and its time, for what was found. */
function Spoken({ said }: { said: Announcement }) {
  const t = useTranslations('maintenance.banner');
  const sentence = (title: string, detail: ReactNode) =>
    t.rich('announcement', { title, detail: () => detail });
  return (
    <>
      {said.end && (
        <>{sentence(t('title.inProgress'), <ExpectedEnd end={said.end} today={said.today} />)} </>
      )}
      {said.upcoming.length > 0 &&
        sentence(
          t(`title.${said.kind}`, { count: said.upcoming.length }),
          said.upcoming.map((window) => (
            <Fragment key={window.id}>
              <Period window={window} />{' '}
            </Fragment>
          )),
        )}
    </>
  );
}

/**
 * The notice's place above the page, with the page's own width and gutters (#3, DS-30): the `app`
 * width, or the reading width when the page under the same `<main>` is a reading `PageShell`.
 */
function Slot({ children }: { children: ReactNode }) {
  return (
    <Box
      sx={(theme) => ({
        width: '100%',
        maxWidth: theme.layout.containerWidth,
        [`main:has([${PAGE_WIDTH_ATTRIBUTE}="reading"]) &`]: {
          maxWidth: theme.layout.readingWidth,
        },
        mx: 'auto',
        px: { xs: 2, sm: 3 },
        pt: { xs: 2, sm: 3 },
      })}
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
 * top of the shell's content. With nothing to announce, or when it cannot be read, it shows
 * nothing and takes no space. The state is always in words, never colour alone (BR-003-15), and
 * every time of day is Brasília's (BR-003-23). Closing it leaves one line behind for the session;
 * a window in progress cannot be closed.
 *
 * BR-003-14, DS-21: the notice is not a live region. A hidden `role="status"` announcer beside it,
 * mounted from the first render, says in a short sentence what was found after the page loaded
 * (`useAnnouncement`), so a page load or a press on close or "Ver aviso" says nothing, and a
 * closed window is not said while it is still to come.
 */
export default function MaintenanceBanner({ initial }: MaintenanceBannerProps) {
  const t = useTranslations('maintenance.banner');
  const snapshot = useMaintenanceSnapshot(initial);
  // what the tab closed is read in the very render that judges a check's result: only hydration
  // renders without it, and its snapshot is the one already known
  const { dismissed, dismiss, restore } = useDismissedWindows();
  const [said, silence] = useAnnouncement(snapshot, dismissed);
  const windows = snapshot?.windows ?? [];
  const current = windows.filter((window) => window.inProgress);
  const upcoming = windows.filter((window) => !window.inProgress);
  // a window not closed yet opens the notice again
  const closed =
    current.length === 0 &&
    upcoming.length > 0 &&
    upcoming.every((window) => dismissed.has(window.id));

  // DS-21: the control that was used goes away, so focus moves to the one that undoes it. A check
  // may also take away or replace what holds the focus: it then goes to "Ver aviso" or to the
  // notice, and to the page when nothing is left, never to <body> and never onto the close button
  // of a notice nobody asked to see. Otherwise a check or a page load never takes focus.
  const showRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const bannerRef = useRef<HTMLDivElement>(null);
  const moveFocus = useRef(false);
  const titleId = useId();
  // Whether the focus is somewhere in the banner. React reports no blur for an element it removes,
  // so this stays true when that happens.
  const focusInside = useRef(false);
  const trackFocus = {
    onFocus: () => {
      focusInside.current = true;
    },
    onBlur: (event: FocusEvent) => {
      // an element still active was blurred with the browser window: the focus has not left it
      if (document.activeElement !== event.target) focusInside.current = false;
    },
  };
  useEffect(() => {
    const pressed = moveFocus.current;
    const lost = focusInside.current && document.activeElement === document.body;
    if (!pressed && !lost) return;
    moveFocus.current = false;
    focusInside.current = false;
    const control = closed ? showRef.current : pressed ? closeRef.current : null;
    const target = control ?? noticeRef.current;
    if (target) target.focus();
    // a check must not scroll the page being read
    else bannerRef.current?.closest('main')?.focus({ preventScroll: true });
  });

  const [next] = upcoming;
  const ids = upcoming.map((window) => window.id);

  const content = () => {
    if (!snapshot || windows.length === 0) return null;

    if (closed && next) {
      return (
        <Slot>
          <Box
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
          // not MUI's default "alert": nothing the visitor did failed, and the announcer says what is
          // new. A group, so the focus it can take lands on something with a name
          role="group"
          aria-labelledby={titleId}
          action={
            inProgress ? undefined : (
              <IconButton
                ref={closeRef}
                color="inherit"
                aria-label={t('close')}
                onClick={() => {
                  moveFocus.current = true;
                  silence();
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
          <AlertTitle id={titleId} sx={{ typography: 'h6', mt: 0, mb: 0.25 }}>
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
  };

  return (
    <>
      {/* unstyled: empty, it has no height and no margin. It stays when what is in it goes, so the
          focus handlers keep an element to be on */}
      <div ref={bannerRef} data-maintenance-banner="" {...trackFocus}>
        {content()}
      </div>
      <Box role="status" sx={visuallyHidden}>
        {/* keyed by the windows: a new node is said even when its words equal the last ones */}
        {said && (
          <span key={said.ids.join()}>
            <Spoken said={said} />
          </span>
        )}
      </Box>
    </>
  );
}
