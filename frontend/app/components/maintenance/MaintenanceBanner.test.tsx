import { act, fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import PageShell from '@/app/components/patterns/PageShell';
import { theme } from '@/app/theme/theme';
import type { MaintenanceSnapshot } from '@/lib/maintenance';
import { reportClientError } from '@/lib/report-client-error';
import { maintenanceSnapshot, maintenanceWindow, OVERNIGHT } from '@/test/maintenance-fixtures';
import { axe, Providers, renderWithProviders } from '@/test/render';
import MaintenanceBanner from './MaintenanceBanner';
import { DISMISSED_STORAGE_KEY } from './use-dismissed-windows';

// SPEC-003 BR-003-03, BR-003-15, BR-003-23 (#3, approved frame DS-30). The network is the only
// fake (TS-03): `fetch` is what the BFF answers.
// Sentry has no port: the one reporting function is replaced to see what is sent (SC-15).
vi.mock('@/lib/report-client-error', () => ({ reportClientError: vi.fn() }));
const fetchMock = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>();
const answer = (snapshot: MaintenanceSnapshot) => Promise.resolve(Response.json(snapshot));
const never = () => new Promise<Response>(() => undefined);

let visibility: DocumentVisibilityState = 'visible';

beforeEach(() => {
  fetchMock.mockReset().mockImplementation(never);
  vi.stubGlobal('fetch', fetchMock);
  window.sessionStorage.clear();
  vi.mocked(reportClientError).mockReset();
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const render = (
  initial: MaintenanceSnapshot | null | undefined,
  scheme: 'light' | 'dark' = 'light',
) => renderWithProviders(<MaintenanceBanner initial={initial} />, { scheme });

/** Where the notice or the closed line goes: always there, empty while there is nothing to show. */
const banner = () => document.querySelector('[data-maintenance-banner]') as HTMLElement;
/** The full notice, labelled by its title. */
const notice = () => screen.getByRole('group');
/** The words of the notice or of the closed line, one entry per line of the screen. */
const text = () => (banner().textContent ?? '').replace(/\s+/g, ' ').trim();
/** Nothing to announce: nothing shown or said, and no space taken. */
function expectNothingShown() {
  expect(banner()).toBeEmptyDOMElement();
  expect(screen.getByRole('status')).toBeEmptyDOMElement();
  expect(getComputedStyle(screen.getByRole('status')).position).toBe('absolute');
  const style = getComputedStyle(banner());
  expect(
    [style.paddingTop, style.paddingBottom, style.marginTop, style.marginBottom, style.minHeight]
      .join('')
      .replace(/0px|0/g, ''),
  ).toBe('');
}
const CLOSE = { name: 'Fechar aviso de manutenção' };
const closeButton = () => screen.getByRole('button', CLOSE);
const noCloseButton = () => screen.queryByRole('button', CLOSE);
const showButton = () => screen.getByRole('button', { name: 'Ver aviso' });

const inProgress = maintenanceWindow({ inProgress: true });
// 21/11/2026 03:00 in Brasília, in the middle of that window
const DURING = '2026-11-21T06:00:00.000Z';

describe('MaintenanceBanner — wording', () => {
  it('announces one window as scheduled, with start, end and the Brasília zone', () => {
    render(maintenanceSnapshot([maintenanceWindow()]));

    expect(text()).toBe(
      'Manutenção programada' +
        'sáb., 21/11/2026 das 02:00 às 04:00 (horário de Brasília). ' +
        'O sistema pode ficar indisponível neste período.',
    );
    expect(notice()).toHaveClass('MuiAlert-colorInfo');
    expect(closeButton()).toBeInTheDocument();
  });

  it('shows both dates of a window that crosses midnight', () => {
    render(maintenanceSnapshot([OVERNIGHT]));

    expect(text()).toBe(
      'Manutenção programada' +
        'De sáb., 05/12/2026, 23:00 até dom., 06/12/2026, 01:00 (horário de Brasília). ' +
        'O sistema pode ficar indisponível neste período.',
    );
  });

  it('calls a window announced with less than 48 h notice "prevista" (BR-003-03)', () => {
    render(maintenanceSnapshot([maintenanceWindow({ announcedInTime: false })]));

    expect(screen.getByText('Manutenção prevista')).toBeInTheDocument();
    expect(text()).not.toContain('programada');
  });

  it('lists several windows in one notice, in the order given (soonest first)', () => {
    render(maintenanceSnapshot([maintenanceWindow(), OVERNIGHT]));

    expect(screen.getByText('Manutenções programadas')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'sáb., 21/11/2026 das 02:00 às 04:00 (horário de Brasília).',
      'sáb., 05/12/2026, 23:00 até dom., 06/12/2026, 01:00 (horário de Brasília).',
    ]);
    expect(text()).toContain('O sistema pode ficar indisponível nesses períodos.');
    expect(screen.getAllByRole('group')).toHaveLength(1);
  });

  it('does not call a list "programadas" when one of them had short notice (BR-003-03)', () => {
    render(maintenanceSnapshot([maintenanceWindow(), { ...OVERNIGHT, announcedInTime: false }]));

    expect(screen.getByText('Manutenções previstas')).toBeInTheDocument();
    expect(text()).not.toContain('programada');
  });

  it('warns while a window is under way, with its expected end and no close button', () => {
    render(maintenanceSnapshot([inProgress], DURING));

    expect(text()).toBe(
      'Manutenção em andamento' +
        'Previsão de término: 04:00 (horário de Brasília). ' +
        'O sistema pode ficar indisponível até lá.',
    );
    expect(notice()).toHaveClass('MuiAlert-colorWarning');
    expect(noCloseButton()).not.toBeInTheDocument();
  });

  it('gives the date of the expected end when it is not today in Brasília', () => {
    // 05/12/2026 23:30 in Brasília; the end is at 01:00 the next day
    render(maintenanceSnapshot([{ ...OVERNIGHT, inProgress: true }], '2026-12-06T02:30:00.000Z'));

    expect(text()).toContain('Previsão de término: dom., 06/12/2026, 01:00 (horário de Brasília).');
  });

  it.each(['first', 'last'])(
    'uses the latest end of overlapping windows under way (the longest listed %s)',
    (place) => {
      const longer = maintenanceWindow({
        id: '64b7f0000000000000000a03',
        endsAt: '2026-11-21T08:00:00.000Z',
        inProgress: true,
      });
      const windows = place === 'first' ? [longer, inProgress] : [inProgress, longer];

      render(maintenanceSnapshot(windows, DURING));

      expect(text()).toContain('Previsão de término: 05:00 (horário de Brasília).');
    },
  );

  // "today" is the day of the check, not the day the window started on
  it('gives the time alone once the day of the end has begun in Brasília', () => {
    // checked 06/12/2026 00:30 in Brasília: started yesterday, ends today at 01:00
    render(maintenanceSnapshot([{ ...OVERNIGHT, inProgress: true }], '2026-12-06T03:30:00.000Z'));

    expect(text()).toContain('Previsão de término: 01:00 (horário de Brasília).');
  });

  it.each([
    [[OVERNIGHT], 'Próxima manutenção:'],
    [[OVERNIGHT, maintenanceWindow({ id: '64b7f0000000000000000a04' })], 'Próximas manutenções:'],
  ])('lists what comes next under the window in progress (%#)', (upcoming, lead) => {
    render(maintenanceSnapshot([inProgress, ...upcoming], DURING));

    expect(screen.getByText('Manutenção em andamento')).toBeInTheDocument();
    expect(screen.getByText(lead)).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(upcoming.length);
    expect(noCloseButton()).not.toBeInTheDocument();
  });

  it.each([
    ['nothing was read', null],
    ['there is no window', maintenanceSnapshot([])],
  ])('shows nothing and takes no space when %s', (_label, initial) => {
    render(initial);

    expectNothingShown();
  });
});

// BR-003-14, DS-21: a screen reader speaks what changes in a live region that already exists. The
// notice is not one: a hidden announcer, there from the first render, gets a short sentence only
// when something found after the page loaded changes what there is to say.
describe('MaintenanceBanner — what a screen reader is told', () => {
  const LOADED = '2026-11-21T05:59:00.000Z';
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const announcer = () => screen.getByRole('status');
  const said = () => (announcer().textContent ?? '').replace(/\s+/g, ' ').trim();
  const loaded = (windows: MaintenanceSnapshot['windows']) => maintenanceSnapshot(windows, LOADED);
  /** The next checks find these windows. */
  const find = (windows: MaintenanceSnapshot['windows'], checkedAt = LOADED) =>
    fetchMock.mockImplementation(() => answer(maintenanceSnapshot(windows, checkedAt)));
  const observe = (target: Element) => {
    const records: MutationRecord[] = [];
    const observer = new MutationObserver((found) => records.push(...found));
    observer.observe(target, { subtree: true, childList: true, characterData: true });
    return () => {
      records.push(...observer.takeRecords());
      return records;
    };
  };
  const SOON = 'sáb., 21/11/2026 das 02:00 às 04:00 (horário de Brasília).';
  const LATER = 'De sáb., 05/12/2026, 23:00 até dom., 06/12/2026, 01:00';
  const OVERNIGHT_PERIOD = `${LATER.slice(3)} (horário de Brasília).`;
  const UNDER_WAY =
    'Manutenção em andamento. Previsão de término: 04:00 (horário de Brasília). ' +
    'O sistema pode ficar indisponível até lá.';

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(LOADED));
  });

  it.each([
    ['the full notice', '', () => notice()],
    ['the closed line', maintenanceWindow().id, () => showButton()],
  ])('says nothing of %s the page came with, which is in no live region', (_label, ids, shown) => {
    window.sessionStorage.setItem(DISMISSED_STORAGE_KEY, ids);

    render(loaded([maintenanceWindow()]));

    expect(announcer()).toBeEmptyDOMElement();
    expect(shown().closest('[role="status"], [aria-live]')).toBeNull();
  });

  it('says nothing when the page of a closed notice is hydrated', async () => {
    const ui = <MaintenanceBanner initial={loaded([maintenanceWindow()])} />;
    const container = document.body.appendChild(document.createElement('div'));
    container.innerHTML = renderToString(<Providers>{ui}</Providers>);
    window.sessionStorage.setItem(DISMISSED_STORAGE_KEY, maintenanceWindow().id);
    const live = container.querySelector('[role="status"]') as Element;
    const changes = observe(live);

    await act(async () => {
      renderWithProviders(ui, { container, hydrate: true });
    });

    expect(showButton()).toBeInTheDocument();
    expect(announcer()).toBe(live);
    expect(changes()).toEqual([]);
    container.remove();
  });

  it('says nothing when the visitor closes or reopens the notice', () => {
    render(loaded([maintenanceWindow()]));
    const changes = observe(announcer());

    act(() => closeButton().click());
    expect(showButton()).toBeInTheDocument();
    act(() => showButton().click());

    expect(closeButton()).toBeInTheDocument();
    expect(changes()).toEqual([]);
  });

  it.each([
    ['announced in time', true, `Manutenção programada. ${SOON}`],
    ['of short notice (BR-003-03)', false, `Manutenção prevista. ${SOON}`],
  ])('says the window a check finds, %s', async (_label, announcedInTime, sentence) => {
    find([maintenanceWindow({ announcedInTime })]);
    render(loaded([]));
    const first = announcer();
    expect(first).toBeEmptyDOMElement();

    await pass(60_000);

    expect(announcer()).toBe(first);
    expect(said()).toBe(sentence);
  });

  it('says only the window that is new', async () => {
    find([maintenanceWindow(), OVERNIGHT]);
    render(loaded([maintenanceWindow()]));

    await pass(60_000);

    expect(said()).toBe(`Manutenção programada. ${OVERNIGHT_PERIOD}`);
  });

  it('says every window one check finds', async () => {
    find([maintenanceWindow(), OVERNIGHT]);
    render(loaded([]));

    await pass(60_000);

    expect(said()).toBe(`Manutenções programadas. ${SOON} ${OVERNIGHT_PERIOD}`);
  });

  it.each([
    ['shown in full', ''],
    ['closed', maintenanceWindow().id],
  ])('says that a window %s has started', async (_label, ids) => {
    window.sessionStorage.setItem(DISMISSED_STORAGE_KEY, ids);
    find([inProgress], DURING);
    render(loaded([maintenanceWindow()]));

    await pass(60_000);

    expect(said()).toBe(UNDER_WAY);
  });

  it('says both when one check finds a window under way and a later one', async () => {
    find([inProgress, OVERNIGHT], DURING);
    render(loaded([]));

    await pass(60_000);

    expect(said()).toBe(`${UNDER_WAY} Manutenção programada. ${OVERNIGHT_PERIOD}`);
  });

  it.each([
    ['the server could not read the windows', null, 60_000],
    ['nobody read them for the page, as on the 404', undefined, 0],
  ])('says what the first check finds when %s', async (_label, initial, after) => {
    find([maintenanceWindow()]);
    render(initial);
    expect(announcer()).toBeEmptyDOMElement();

    await pass(after);

    expect(said()).toBe(`Manutenção programada. ${SOON}`);
  });

  it('does not repeat itself on a check that finds the same, past Brasília midnight too', async () => {
    const underWay = { ...OVERNIGHT, inProgress: true };
    // 05/12/2026 23:59 in Brasília, then 06/12/2026 00:00
    find([underWay], '2026-12-06T02:59:00.000Z');
    render(null);
    await pass(60_000);
    expect(said()).toContain('Previsão de término: dom., 06/12/2026, 01:00');
    const changes = observe(announcer());

    find([underWay], '2026-12-06T03:00:00.000Z');
    await pass(60_000);

    // the notice itself drops the day, which is no news
    expect(notice()).toHaveTextContent('Previsão de término: 01:00');
    expect(changes()).toEqual([]);
  });

  it.each([
    [
      'on the same day',
      { startsAt: '2026-11-21T08:00:00.000Z', endsAt: '2026-11-21T09:00:00.000Z' },
      'Manutenção programada. sáb., 21/11/2026 das 05:00 às 06:00 (horário de Brasília).',
    ],
    ['at the very same times', {}, `Manutenção programada. ${SOON}`],
  ])('speaks again when another window takes its place %s', async (_label, times, sentence) => {
    find([maintenanceWindow()]);
    render(loaded([]));
    await pass(60_000);
    const changes = observe(announcer());

    find([maintenanceWindow({ id: '64b7f0000000000000000a05', ...times })]);
    await pass(60_000);

    expect(said()).toBe(sentence);
    // something was added to the region, or a screen reader would stay silent
    expect(changes().length).toBeGreaterThan(0);
  });

  it('speaks again of a second window under way that ends when the first does', async () => {
    find([inProgress], DURING);
    render(loaded([maintenanceWindow()]));
    await pass(60_000);
    const changes = observe(announcer());

    find([inProgress, { ...inProgress, id: '64b7f0000000000000000a06' }], DURING);
    await pass(60_000);

    expect(said()).toBe(UNDER_WAY);
    expect(changes().length).toBeGreaterThan(0);
  });

  it.each([
    ['every window it spoke of is gone', []],
    ['one of the windows it spoke of is gone', [OVERNIGHT]],
  ])('is emptied when %s', async (_label, left) => {
    find([maintenanceWindow(), OVERNIGHT]);
    render(loaded([]));
    await pass(60_000);
    expect(said()).not.toBe('');

    find(left);
    await pass(60_000);

    expect(announcer()).toBeEmptyDOMElement();
  });

  it('keeps its sentence when a window it did not speak of is gone', async () => {
    find([maintenanceWindow(), OVERNIGHT]);
    render(loaded([maintenanceWindow()]));
    await pass(60_000);

    find([OVERNIGHT]);
    await pass(60_000);

    expect(said()).toBe(`Manutenção programada. ${OVERNIGHT_PERIOD}`);
  });

  // the screen keeps a closed window to one line, so it is no news however the first result arrives
  const FIRST_RESULTS = [
    ['the server could not read the windows', null, 60_000],
    ['nobody read them for the page, as on the 404', undefined, 0],
  ] as const;
  const close = (...ids: string[]) =>
    window.sessionStorage.setItem(DISMISSED_STORAGE_KEY, ids.join());

  it.each(FIRST_RESULTS)(
    'never says a window closed in this tab when %s',
    async (_label, initial, after) => {
      close(maintenanceWindow().id);
      find([maintenanceWindow()]);
      render(initial);
      const changes = observe(announcer());

      await pass(after);

      expect(showButton()).toBeInTheDocument();
      expect(changes()).toEqual([]);
    },
  );

  it.each(FIRST_RESULTS)(
    'never says a closed window on a hydrated page when %s',
    async (_label, initial, after) => {
      const ui = <MaintenanceBanner initial={initial} />;
      const container = document.body.appendChild(document.createElement('div'));
      onTestFinished(() => container.remove());
      container.innerHTML = renderToString(<Providers>{ui}</Providers>);
      close(maintenanceWindow().id);
      find([maintenanceWindow()]);
      const live = container.querySelector('[role="status"]') as Element;
      const changes = observe(live);
      await act(async () => {
        renderWithProviders(ui, { container, hydrate: true });
      });

      await pass(after);

      expect(showButton()).toBeInTheDocument();
      expect(announcer()).toBe(live);
      expect(changes()).toEqual([]);
    },
  );

  it('never says a closed window when the storage is blocked', async () => {
    const blocked = () => {
      throw new DOMException('denied', 'SecurityError');
    };
    const storage = [
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked),
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked),
    ];
    try {
      const before = render(loaded([maintenanceWindow()]));
      act(() => closeButton().click());
      before.unmount();

      // the next page of the same visit reads the windows itself
      find([maintenanceWindow()]);
      render(undefined);
      const changes = observe(announcer());
      await pass(0);

      expect(showButton()).toBeInTheDocument();
      expect(changes()).toEqual([]);
    } finally {
      // a write the storage takes ends the in-memory fallback, which would outlive the test
      storage.forEach((spy) => spy.mockRestore());
      screen.queryByRole('button', { name: 'Ver aviso' })?.click();
    }
  });

  it.each(FIRST_RESULTS)(
    'still says a closed window that is under way when %s',
    async (_label, initial, after) => {
      close(inProgress.id);
      find([inProgress], DURING);
      render(initial);

      await pass(after);

      expect(said()).toBe(UNDER_WAY);
    },
  );

  it.each([
    [
      'the new window of a notice that opens again',
      [maintenanceWindow(), OVERNIGHT],
      maintenanceWindow().id,
      `Manutenção programada. ${OVERNIGHT_PERIOD}`,
    ],
    [
      'what is under way, not a closed later window',
      [inProgress, OVERNIGHT],
      OVERNIGHT.id,
      UNDER_WAY,
    ],
  ])('says only %s', async (_label, windows, closed, sentence) => {
    close(closed);
    find(windows, DURING);
    render(undefined);

    await pass(0);

    expect(notice()).toBeInTheDocument();
    expect(said()).toBe(sentence);
  });

  it('never says a closed window that a later check brings back', async () => {
    close(maintenanceWindow().id);
    find([maintenanceWindow()]);
    render(loaded([]));
    const changes = observe(announcer());

    await pass(60_000);

    expect(showButton()).toBeInTheDocument();
    expect(changes()).toEqual([]);
  });

  it('is emptied when the visitor closes the notice, and stays so on "Ver aviso"', async () => {
    find([maintenanceWindow()]);
    render(loaded([]));
    await pass(60_000);

    act(() => closeButton().click());
    expect(announcer()).toBeEmptyDOMElement();

    act(() => showButton().click());
    expect(announcer()).toBeEmptyDOMElement();
  });
});

// BR-003-14: the notice's own place, there before there is anything to show.
describe('MaintenanceBanner — the place of the notice', () => {
  const before = maintenanceSnapshot([], '2026-11-21T05:59:00.000Z');
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(before.checkedAt));
  });

  it('is there before there is anything to show, and a window found later lands in it', async () => {
    fetchMock.mockImplementation(() =>
      answer(maintenanceSnapshot([maintenanceWindow({ inProgress: true })], DURING)),
    );
    render(before);
    const first = banner();
    expectNothingShown();

    await pass(60_000);

    expect(banner()).toBe(first);
    expect(first).toHaveTextContent('Manutenção em andamento');
  });

  it('is the same one when a window starts while the notice is closed', async () => {
    window.sessionStorage.setItem(DISMISSED_STORAGE_KEY, maintenanceWindow().id);
    fetchMock.mockImplementation(() => answer(maintenanceSnapshot([inProgress], DURING)));
    render(maintenanceSnapshot([maintenanceWindow()], before.checkedAt));
    const first = banner();
    expect(first).toHaveTextContent('Ver aviso');

    await pass(60_000);

    expect(banner()).toBe(first);
    expect(first).toHaveTextContent('Manutenção em andamento');
  });

  it('holds the notice as a labelled group: no alert, and the announcer the one status', () => {
    render(maintenanceSnapshot([maintenanceWindow()]));

    expect(screen.getByRole('group', { name: 'Manutenção programada' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getAllByRole('status')).toHaveLength(1);
  });

  it.each([
    ['full', maintenanceSnapshot([maintenanceWindow()], before.checkedAt), ''],
    [
      'closed',
      maintenanceSnapshot([maintenanceWindow()], before.checkedAt),
      maintenanceWindow().id,
    ],
    ['under way', maintenanceSnapshot([inProgress], DURING), ''],
  ])('is not touched by a check that finds the same (%s)', async (_label, state, closed) => {
    window.sessionStorage.setItem(DISMISSED_STORAGE_KEY, closed);
    vi.setSystemTime(new Date(state.checkedAt));
    // the server's clock moves on between two checks; nothing shown does
    fetchMock.mockImplementation(() =>
      answer({ ...state, checkedAt: new Date(Date.now()).toISOString() }),
    );
    render(state);
    const mutations: MutationRecord[] = [];
    const observer = new MutationObserver((records) => mutations.push(...records));
    for (const target of [banner(), screen.getByRole('status')]) {
      observer.observe(target, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
    }

    await pass(60_000);
    await pass(60_000);

    mutations.push(...observer.takeRecords());
    observer.disconnect();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(mutations).toEqual([]);
  });
});

// The approved frame (#3, DS-30): the notice has the page's own width and margins.
describe('MaintenanceBanner — width', () => {
  it.each([
    ['app', '1200px'],
    ['reading', '720px'],
  ] as const)('follows a %s-width page (%s)', (width, expected) => {
    renderWithProviders(
      <main>
        <MaintenanceBanner initial={maintenanceSnapshot([maintenanceWindow()])} />
        <PageShell width={width}>Página</PageShell>
      </main>,
    );

    expect(getComputedStyle(banner().firstElementChild as Element).maxWidth).toBe(expected);
  });
});

describe('MaintenanceBanner — accessibility (TS-19, DS-22)', () => {
  it.each(['light', 'dark'] as const)('passes axe in every state (%s)', async (scheme) => {
    const user = userEvent.setup();
    const states: MaintenanceSnapshot[] = [
      maintenanceSnapshot([maintenanceWindow()]),
      maintenanceSnapshot([maintenanceWindow(), OVERNIGHT]),
      maintenanceSnapshot([inProgress, OVERNIGHT], DURING),
    ];
    for (const state of states) {
      const view = render(state, scheme);
      expect(await axe(view.container)).toHaveNoViolations();
      view.unmount();
    }

    const { container } = render(maintenanceSnapshot([maintenanceWindow()]), scheme);
    await user.click(closeButton());
    expect(await axe(container)).toHaveNoViolations();
  });
});

// Approved frame (DS-30, #3). jsdom resolves no `var()`, so what is asserted is which theme token
// each part takes; the tokens' values and contrast in each scheme are DS-08's test.

/** The value a property ends with in the CSS emitted for the element's own class: jsdom's computed
 * style drops a margin written as `calc(var(...))`. */
function declared(element: HTMLElement, property: string): string | undefined {
  const own = [...element.classList].find((name) => name.startsWith('css-'));
  const css = [...document.querySelectorAll('style')].map((style) => style.textContent).join('');
  const rules = css.match(new RegExp(`\\.${own}\\{[^}]*\\}`, 'g')) ?? [];
  const values = rules.join('').matchAll(new RegExp(`[{;]${property}:([^;}]+)`, 'g'));
  return [...values].at(-1)?.[1];
}

describe('MaintenanceBanner — the approved look', () => {
  const token = (name: string) => expect.stringMatching(`var\\(--mui-palette-${name}[,)]`);

  it.each([
    ['light', 'info', maintenanceSnapshot([maintenanceWindow()]), 'Manutenção programada'],
    ['dark', 'info', maintenanceSnapshot([maintenanceWindow()]), 'Manutenção programada'],
    ['light', 'warning', maintenanceSnapshot([inProgress], DURING), 'Manutenção em andamento'],
    ['dark', 'warning', maintenanceSnapshot([inProgress], DURING), 'Manutenção em andamento'],
  ] as const)('takes the frame styles (%s, %s)', (scheme, severity, state, heading) => {
    render(state, scheme);
    const box = getComputedStyle(notice());
    // the first child of an Alert is its icon
    const icon = getComputedStyle(notice().firstElementChild as HTMLElement);
    const titleElement = screen.getByText(heading);
    const title = getComputedStyle(titleElement);

    expect({
      background: box.backgroundColor,
      text: box.color,
      radius: box.borderRadius,
      icon: icon.color,
      iconOpacity: icon.opacity,
      titleSize: title.fontSize,
      titleWeight: title.fontWeight,
      titleAbove: declared(titleElement, 'margin-top'),
      titleGap: declared(titleElement, 'margin-bottom'),
    }).toEqual({
      background: token(`${severity}-soft`),
      text: token('text-primary'),
      radius: `${theme.shape.panelRadius}px`,
      icon: token(`${severity}-main`),
      iconOpacity: '1',
      titleSize: theme.typography.h6.fontSize,
      titleWeight: '600',
      titleAbove: '0',
      // 2px: a quarter of the 8px unit
      titleGap: expect.stringContaining('calc(0.25 * var(--mui-spacing'),
    });
  });
});

// DS-21: a check that finds a window under way takes the controls away; focus must not go with them.
describe('MaintenanceBanner — focus when a window gets under way', () => {
  const started = maintenanceSnapshot([inProgress], DURING);
  // a minute before DURING, so that check is the first one due
  const before = maintenanceSnapshot([maintenanceWindow()], '2026-11-21T05:59:00.000Z');
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const press = (button: HTMLElement) =>
    act(() => {
      button.focus();
      button.click();
    });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(before.checkedAt));
    window.sessionStorage.setItem(DISMISSED_STORAGE_KEY, maintenanceWindow().id);
    fetchMock.mockImplementation(() => answer(started));
  });

  const expectNoticeFocused = () => {
    expect(screen.getByText('Manutenção em andamento')).toBeInTheDocument();
    expect(noCloseButton()).not.toBeInTheDocument();
    expect(notice()).toHaveFocus();
    expect(notice()).toHaveAttribute('tabindex', '-1');
  };

  it('focuses the notice when the check lands together with "Ver aviso"', async () => {
    render(before);

    // one act: the check's answer and the press are rendered at once
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
      showButton().focus();
      showButton().click();
    });

    expectNoticeFocused();
  });

  it('focuses the notice when the close button "Ver aviso" led to goes away', async () => {
    render(before);
    await press(showButton());
    expect(closeButton()).toHaveFocus();

    await pass(60_000);

    expectNoticeFocused();
  });

  it('focuses the notice when "Ver aviso" itself goes away while focused', async () => {
    render(before);
    act(() => showButton().focus());

    await pass(60_000);

    expectNoticeFocused();
  });

  it('takes no focus from someone who had left the notice', async () => {
    render(before);
    act(() => {
      showButton().focus();
      showButton().blur();
    });

    await pass(60_000);

    expect(screen.getByText('Manutenção em andamento')).toBeInTheDocument();
    expect(document.body).toHaveFocus();
  });
});

// DS-21: a check may take the focused part away or replace it. Focus never falls to <body>, and a
// check never puts it on the button that would close a notice nobody has read.
describe('MaintenanceBanner — focus when a check changes what is shown', () => {
  const NOW = '2026-11-18T15:00:00.000Z';
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const main = () => screen.getByRole('main');
  const renderInMain = (initial: MaintenanceSnapshot) =>
    renderWithProviders(
      <main tabIndex={-1}>
        <MaintenanceBanner initial={initial} />
      </main>,
    );
  /** The next check finds these windows. */
  const next = (windows: MaintenanceSnapshot['windows'], checkedAt = NOW) =>
    fetchMock.mockImplementation(() => answer(maintenanceSnapshot(windows, checkedAt)));

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW));
  });

  it('goes to the page when the window behind the close button is cancelled', async () => {
    next([]);
    renderInMain(maintenanceSnapshot([maintenanceWindow()], NOW));
    act(() => closeButton().focus());
    const focus = vi.spyOn(main(), 'focus');

    await pass(60_000);

    expectNothingShown();
    expect(main()).toHaveFocus();
    // a check must not scroll the page being read
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it('goes to the page when the window behind "Ver aviso" is cancelled', async () => {
    window.sessionStorage.setItem(DISMISSED_STORAGE_KEY, maintenanceWindow().id);
    next([]);
    renderInMain(maintenanceSnapshot([maintenanceWindow()], NOW));
    act(() => showButton().focus());

    await pass(60_000);

    expect(main()).toHaveFocus();
  });

  it('goes to the page when the notice that holds it ends', async () => {
    next([]);
    renderInMain(maintenanceSnapshot([inProgress], DURING));
    vi.setSystemTime(new Date(DURING));
    act(() => notice().focus());

    await pass(60_000);

    expect(main()).toHaveFocus();
  });

  it('goes to "Ver aviso" when the focused notice gives way to the closed line', async () => {
    window.sessionStorage.setItem(DISMISSED_STORAGE_KEY, OVERNIGHT.id);
    next([OVERNIGHT]);
    renderInMain(maintenanceSnapshot([inProgress, OVERNIGHT], NOW));
    act(() => notice().focus());

    await pass(60_000);

    expect(showButton()).toHaveFocus();
  });

  it('goes to the notice, not the close button, when a check reopens it', async () => {
    window.sessionStorage.setItem(DISMISSED_STORAGE_KEY, maintenanceWindow().id);
    next([maintenanceWindow(), OVERNIGHT]);
    renderInMain(maintenanceSnapshot([maintenanceWindow()], NOW));
    act(() => showButton().focus());

    await pass(60_000);

    expect(closeButton()).not.toHaveFocus();
    expect(notice()).toHaveFocus();
  });

  it('is still kept when the browser window had lost focus', async () => {
    next([]);
    renderInMain(maintenanceSnapshot([maintenanceWindow()], NOW));
    act(() => closeButton().focus());
    // leaving the browser window blurs the element, which stays the active one
    fireEvent.blur(closeButton());
    expect(closeButton()).toHaveFocus();

    await pass(60_000);

    expect(main()).toHaveFocus();
  });

  it.each([
    ['the close button', '', closeButton],
    ['"Ver aviso"', maintenanceWindow().id, showButton],
  ])('stays on %s across a check that finds the same', async (_label, ids, control) => {
    window.sessionStorage.setItem(DISMISSED_STORAGE_KEY, ids);
    next([maintenanceWindow()]);
    renderInMain(maintenanceSnapshot([maintenanceWindow()], NOW));
    act(() => control().focus());

    await pass(60_000);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(control()).toHaveFocus();
  });

  it('is not taken from someone who had moved elsewhere', async () => {
    next([]);
    renderInMain(maintenanceSnapshot([maintenanceWindow()], NOW));
    act(() => {
      closeButton().focus();
      closeButton().blur();
    });

    await pass(60_000);

    expect(document.body).toHaveFocus();
  });
});

describe('MaintenanceBanner — closing', () => {
  it('leaves one line with "Ver aviso", moves focus to it, and reopens', async () => {
    const user = userEvent.setup();
    render(maintenanceSnapshot([maintenanceWindow()]));
    expect(document.body).toHaveFocus();

    await user.click(closeButton());

    expect(text()).toBe('Manutenção programada para sáb., 21/11/2026.Ver aviso');
    expect(showButton()).toHaveFocus();
    expect(window.sessionStorage.getItem(DISMISSED_STORAGE_KEY)).toBe(maintenanceWindow().id);

    await user.keyboard('{Enter}');

    expect(screen.getByText('Manutenção programada')).toBeInTheDocument();
    expect(closeButton()).toHaveFocus();
    expect(window.sessionStorage.getItem(DISMISSED_STORAGE_KEY)).toBe('');
  });

  it.each([
    [true, '2 manutenções programadas, a próxima em sáb., 21/11/2026.'],
    [false, '2 manutenções previstas, a próxima em sáb., 21/11/2026.'],
  ])('counts several closed windows (announced in time: %s)', async (announcedInTime, line) => {
    const user = userEvent.setup();
    render(maintenanceSnapshot([maintenanceWindow({ announcedInTime }), OVERNIGHT]));

    await user.click(closeButton());

    expect(text()).toBe(`${line}Ver aviso`);
  });

  it('says "prevista" on the closed line of a short-notice window', async () => {
    const user = userEvent.setup();
    render(maintenanceSnapshot([maintenanceWindow({ announcedInTime: false })]));

    await user.click(closeButton());

    expect(text()).toBe('Manutenção prevista para sáb., 21/11/2026.Ver aviso');
  });

  it('stays closed when the page is mounted again in the same session, without taking focus', () => {
    window.sessionStorage.setItem(DISMISSED_STORAGE_KEY, maintenanceWindow().id);

    render(maintenanceSnapshot([maintenanceWindow()]));

    expect(showButton()).not.toHaveFocus();
    expect(noCloseButton()).not.toBeInTheDocument();
  });

  it('opens again for a window that was not closed', () => {
    window.sessionStorage.setItem(DISMISSED_STORAGE_KEY, maintenanceWindow().id);

    render(maintenanceSnapshot([maintenanceWindow(), OVERNIGHT]));

    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(closeButton()).toBeInTheDocument();
  });

  it('shows a closed window in full once it is under way', () => {
    window.sessionStorage.setItem(DISMISSED_STORAGE_KEY, inProgress.id);

    render(maintenanceSnapshot([inProgress], DURING));

    expect(screen.getByText('Manutenção em andamento')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ver aviso' })).not.toBeInTheDocument();
  });

  it('shows a window under way in full although the later ones were closed', () => {
    window.sessionStorage.setItem(DISMISSED_STORAGE_KEY, OVERNIGHT.id);

    render(maintenanceSnapshot([inProgress, OVERNIGHT], DURING));

    expect(screen.getByText('Manutenção em andamento')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ver aviso' })).not.toBeInTheDocument();
  });

  // last in this block: the in-memory fallback lives as long as the module
  it('still closes and reopens when the storage is blocked', async () => {
    const blocked = () => {
      throw new DOMException('denied', 'SecurityError');
    };
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked);
    const user = userEvent.setup();
    render(maintenanceSnapshot([maintenanceWindow()]));

    await user.click(closeButton());
    expect(showButton()).toBeInTheDocument();

    await user.click(showButton());
    expect(closeButton()).toBeInTheDocument();
  });
});

describe('MaintenanceBanner — re-checking an open page', () => {
  const NOW = new Date('2026-11-18T15:00:00.000Z');
  const fresh = (windows = [maintenanceWindow()]) =>
    maintenanceSnapshot(windows, NOW.toISOString());
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const see = (state: DocumentVisibilityState) =>
    act(async () => {
      visibility = state;
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(0);
    });

  beforeEach(() => {
    window.sessionStorage.clear();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  it('asks the BFF once a minute and no more often', async () => {
    fetchMock.mockImplementation(() => answer(fresh()));
    render(fresh());

    await pass(59_999);
    expect(fetchMock).not.toHaveBeenCalled();

    await pass(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/maintenance/upcoming');
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ cache: 'no-store' });

    await pass(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('inserts a window found while the page is open, once', async () => {
    fetchMock.mockImplementation(() => answer(fresh()));
    render(fresh([]));
    expectNothingShown();

    await pass(60_000);
    const inserted = notice();
    await pass(60_000);

    expect(notice()).toBe(inserted);
    expect(screen.getAllByRole('group')).toHaveLength(1);
    expect(document.body).toHaveFocus();
  });

  it('takes the notice away when the window is gone', async () => {
    fetchMock.mockImplementation(() => answer(fresh([])));
    render(fresh());

    await pass(60_000);

    expectNothingShown();
  });

  it.each([
    ['the network fails', () => Promise.reject(new TypeError('fetch failed'))],
    [
      'the BFF answers an error',
      () => Promise.resolve(Response.json({ code: 'BACKEND_UNAVAILABLE' }, { status: 502 })),
    ],
    ['the body is not a snapshot', () => Promise.resolve(Response.json({ items: [] }))],
    ['the body is not JSON', () => Promise.resolve(new Response('<html>'))],
  ])('keeps what it shows when %s, and tries again', async (_label, failure) => {
    fetchMock.mockImplementation(failure);
    render(fresh());

    await pass(60_000);
    expect(screen.getByText('Manutenção programada')).toBeInTheDocument();

    await pass(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('asks nothing while hidden and checks when seen again after a minute', async () => {
    fetchMock.mockImplementation(() => answer(fresh()));
    render(fresh());

    await see('hidden');
    await pass(300_000);
    expect(fetchMock).not.toHaveBeenCalled();

    await see('visible');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('waits out the minute when seen again early', async () => {
    fetchMock.mockImplementation(() => answer(fresh()));
    render(fresh());

    await pass(20_000);
    await see('hidden');
    await pass(10_000);
    await see('visible');
    await pass(29_999);
    expect(fetchMock).not.toHaveBeenCalled();

    await pass(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('waits a minute after the server could not read the windows', async () => {
    fetchMock.mockImplementation(() => answer(fresh()));
    render(null);

    await pass(59_999);
    expect(fetchMock).not.toHaveBeenCalled();

    await pass(1);
    expect(notice()).toBeInTheDocument();
  });

  it('checks at once when nobody read them for the page', async () => {
    fetchMock.mockImplementation(() => answer(fresh()));
    render(undefined);

    await pass(0);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(notice()).toBeInTheDocument();
  });

  it('checks at once when the snapshot is old, as one served from a cache is', async () => {
    fetchMock.mockImplementation(() => answer(fresh([])));
    render(maintenanceSnapshot([maintenanceWindow()], '2026-11-18T14:50:00.000Z'));

    await pass(0);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expectNothingShown();
  });

  // one check at a time; the one before is given up and its answer never applied
  it('gives up the check before when a new one starts', async () => {
    render(fresh());

    await pass(60_000);
    const first = fetchMock.mock.calls[0]?.[1]?.signal;
    expect(first?.aborted).toBe(false);

    await pass(60_000);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(first?.aborted).toBe(true);
    expect(fetchMock.mock.calls[1]?.[1]?.signal?.aborted).toBe(false);
  });

  it('does not apply the answer of a check it gave up, however late it arrives', async () => {
    let finishBody: (body: unknown) => void = () => undefined;
    const body = new Promise((resolve) => (finishBody = resolve));
    fetchMock.mockImplementationOnce(() =>
      Promise.resolve({ ok: true, status: 200, json: () => body } as Response),
    );
    render(fresh());
    await pass(60_000);
    // the next check starts while the body of this one is still arriving
    await pass(60_000);

    await act(async () => {
      finishBody(fresh([]));
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByText('Manutenção programada')).toBeInTheDocument();
  });

  // how old the server's snapshot may be before it is read again at once
  it.each([
    [60_000, 0],
    [61_000, 1],
  ])('takes a snapshot %i ms old as fresh enough or not (%i check at once)', async (age, calls) => {
    render(maintenanceSnapshot([maintenanceWindow()], new Date(NOW.getTime() - age).toISOString()));

    await pass(0);

    expect(fetchMock).toHaveBeenCalledTimes(calls);
  });

  // DV-11: the BFF's server side reports what it cannot get from the API; an answer the browser
  // cannot read is known only here
  it.each([
    [
      'the body is not a snapshot',
      () => Promise.resolve(Response.json({ items: [{ message: 'texto sigiloso' }] })),
      'The BFF answered an unexpected body',
    ],
    [
      'the body is not JSON',
      () => Promise.resolve(new Response('<html>texto sigiloso')),
      'The BFF answered a body that is not JSON',
    ],
  ])('reports once, with a fixed label and no payload, when %s', async (_label, bad, message) => {
    fetchMock.mockImplementation(bad);
    render(fresh());

    await pass(60_000);
    await pass(60_000);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const calls = vi.mocked(reportClientError).mock.calls;
    expect(calls.map(([error, context]) => [(error as Error).message, context?.where])).toEqual([
      [message, 'useMaintenanceSnapshot'],
    ]);
    expect((calls[0]?.[0] as Error).cause).toBeUndefined();
    expect((calls[0]?.[0] as Error).message).not.toContain('sigiloso');
  });

  const unreadable = (error: Error) => () =>
    Promise.resolve({ ok: true, status: 200, json: () => Promise.reject(error) } as Response);

  it.each([
    ['the network fails', () => Promise.reject(new TypeError('fetch failed'))],
    ['the request is aborted', () => Promise.reject(new DOMException('aborted', 'AbortError'))],
    [
      'the BFF answers 502',
      () => Promise.resolve(Response.json({ code: 'BACKEND_UNAVAILABLE' }, { status: 502 })),
    ],
    ['the connection drops during the body', unreadable(new TypeError('terminated'))],
    ['the body read is aborted', unreadable(new DOMException('aborted', 'AbortError'))],
  ])('reports nothing when %s', async (_label, failure) => {
    fetchMock.mockImplementation(failure);
    render(fresh());

    await pass(60_000);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(reportClientError).not.toHaveBeenCalled();
  });

  it('drops the request in flight and stops when it leaves the page', async () => {
    const { unmount } = render(fresh());
    await pass(60_000);
    const signal = fetchMock.mock.calls[0]?.[1]?.signal;

    unmount();
    await pass(300_000);

    expect(signal?.aborted).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
