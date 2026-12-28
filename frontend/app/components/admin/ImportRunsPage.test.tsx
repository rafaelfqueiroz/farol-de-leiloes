import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBff, pageOf, refusal } from '@/app/components/support/support-test-support';
import { axe, renderWithProviders as render } from '@/test/render';
import ImportRunsPage from './ImportRunsPage';
import { emptyDay, importRun } from './import-runs-test-support';

// SPEC-004 BR-004-27, BR-004-28 (frame of /admin/imports, approved on #4).
const LIST = (page: number) => `GET /api/admin/import-runs?page=${page}&pageSize=20`;
const CAPTION = 'Importações diárias da lista da Caixa, da mais recente para a mais antiga';

const runs = [
  importRun({
    brasiliaDate: '2026-11-23',
    startedAt: '2026-11-23T09:02:00.000Z',
    endedAt: '2026-11-23T09:40:00.000Z',
    inProgress: true,
    listGeneratedOn: '2026-11-23',
  }),
  emptyDay('2026-11-22', { failureReasons: ['NO_NEW_LIST'] }),
  emptyDay('2026-11-20', { nationalHoliday: true, failureReasons: ['NO_NEW_LIST'] }),
  emptyDay('2026-11-19', {
    outcome: 'FAILED',
    failureReasons: ['TIMEOUT', 'LIST_UNREACHABLE'],
  }),
  importRun({
    brasiliaDate: '2026-11-18',
    startedAt: '2026-11-18T09:01:00.000Z',
    endedAt: '2026-11-18T11:47:00.000Z',
    blocked: true,
  }),
  importRun(),
  emptyDay('2026-11-16', {
    outcome: 'REJECTED_LIST',
    listGeneratedOn: '2026-11-16',
    rowCount: 9760,
    failureReasons: ['TRUNCATED_LIST'],
  }),
  emptyDay('2026-11-13', { outcome: 'NO_NEW_LIST', failureReasons: ['NO_NEW_LIST'] }),
];

let bff: ReturnType<typeof fakeBff>;

beforeEach(() => {
  bff = fakeBff({ [LIST(1)]: { body: pageOf(runs) } });
});

afterEach(() => vi.unstubAllGlobals());

const page = (scheme: 'light' | 'dark' = 'light') =>
  render(
    <main>
      <ImportRunsPage />
    </main>,
    { scheme },
  );

// jsdom applies no container query: the cards are the visible layout, the table is hidden
const cards = () => screen.findByRole('list', { name: CAPTION });
const card = async (date: string) =>
  within(await cards()).getByRole('listitem', { name: `Importação de ${date}` });
const table = () => screen.getByRole('table', { name: CAPTION, hidden: true });
const row = (date: string) =>
  within(table()).getByRole('rowheader', { name: new RegExp(`^${date}`), hidden: true })
    .parentElement as HTMLElement;
const cellsOf = (date: string) =>
  within(row(date))
    .getAllByRole('cell', { hidden: true })
    .map((cell) => cell.textContent);

describe('the list of Import Runs', () => {
  it.each(['light', 'dark'] as const)(
    'BR-004-28: reads page 1, newest first, as cards and as a table (%s)',
    async (scheme) => {
      page(scheme);

      const items = within(await cards()).getAllByRole('listitem', { name: /^Importação de/ });
      expect(items.map((item) => item.getAttribute('aria-label'))).toEqual(
        ['23', '22', '20', '19', '18', '17', '16', '13'].map(
          (day) => `Importação de ${day}/11/2026`,
        ),
      );
      expect(screen.getByRole('heading', { level: 1, name: 'Importações' })).toBeVisible();
      expect(bff.calls.map((call) => `${call.method} ${call.path}`)).toEqual([LIST(1)]);
      expect(
        within(table())
          .getAllByRole('columnheader', { hidden: true })
          .map((header) => header.textContent),
      ).toEqual([
        'Datadia em Brasília',
        'Resultado',
        'Início–fimhorário de Brasília',
        'Lista gerada em',
        'Linhas',
        'Novos / Alterados / Indisponíveis',
        'Ativos',
        'Detalhes coletados / com falha',
        'Bloqueio',
      ]);
    },
  );

  // #387: axe was most of the time of the list test and grows with the DOM, which draws every run
  // twice (cards and table). All eight runs in one test came too close to the 5 s limit on a loaded
  // runner, so each pass reads two, and together they are every run in both schemes. jsdom hides the table, so
  // axe reads the cards here; the table's axe pass is E2E's (TS-23).
  const pairs = Array.from({ length: Math.ceil(runs.length / 2) }, (_, index) => {
    const pair = runs.slice(index * 2, index * 2 + 2);
    return [pair.map((run) => run.brasiliaDate).join(' and '), pair] as const;
  });

  describe.each(['light', 'dark'] as const)('BR-004-28: the list passes axe (%s)', (scheme) => {
    it.each(pairs)('with the runs of %s', async (_, pair) => {
      bff.routes[LIST(1)] = { body: pageOf(pair) };
      const { baseElement } = page(scheme);
      await cards();

      expect(await axe(baseElement)).toHaveNoViolations();
    });
  });

  it('BR-004-27: shows every field of an applied run, in the table and in its card', async () => {
    page();
    await cards();

    expect(cellsOf('17/11/2026')).toEqual([
      'Sucesso',
      '06:03–09:21',
      '17/11/2026',
      '31.498',
      '203 / 1.187 / 160',
      '28.944',
      '2.204 / 9',
      '—Sem bloqueio',
    ]);
    const item = await card('17/11/2026');
    expect(item).toHaveTextContent('terça-feira');
    expect(item).toHaveTextContent('06:03–09:21');
    for (const fact of [
      'Lista gerada em17/11/2026',
      'Linhas31.498',
      'Novos203',
      'Alterados1.187',
      'Indisponíveis160',
      'Ativos28.944',
      'Detalhes coletados2.204',
      'Detalhes com falha9',
    ]) {
      expect(item).toHaveTextContent(fact);
    }
    expect(within(item).queryByRole('button')).not.toBeInTheDocument();
  });

  it.each([
    ['23/11/2026', 'Em andamento'],
    ['22/11/2026', 'Sem atualização'],
    ['19/11/2026', 'Falhou'],
    ['18/11/2026', 'Sucesso'],
    ['16/11/2026', 'Lista rejeitada'],
    ['13/11/2026', 'Sem lista nova'],
  ])('BR-004-27: names the result of %s as %s', async (date, label) => {
    page();

    expect(within(await card(date)).getByText(label)).toBeVisible();
    expect(cellsOf(date)[0]).toBe(label);
  });

  it('a run in progress has no end time', async () => {
    page();

    expect(await card('23/11/2026')).toHaveTextContent('Início 06:02, em andamento');
    expect(cellsOf('23/11/2026')[1]).toBe('06:02–…em andamento');
    expect(await card('23/11/2026')).not.toHaveTextContent('06:40');
  });

  it('BR-003-23, DS-29: names the zone once, in one visible line above the cards, and in no card', async () => {
    page();
    const list = await cards();

    // exactly one, so a screen reader hears it once; the table says it in its column header
    const line = screen.getByText('Horário de Brasília.');
    expect(line).toBeVisible();
    expect(line.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(list).not.toContainElement(line);
    expect(list).not.toHaveTextContent(/horário de Brasília/i);
    expect(
      screen.getByRole('region', { name: /Lista de importações/, hidden: true }),
    ).not.toContainElement(line);
  });

  it('BR-004-31: says feriado on a national holiday, short in the table', async () => {
    page();

    expect(await card('20/11/2026')).toHaveTextContent('sexta-feira · feriado');
    expect(row('20/11/2026')).toHaveTextContent('sex · feriado');
    expect(await card('22/11/2026')).toHaveTextContent('domingo');
    expect(await card('22/11/2026')).not.toHaveTextContent('feriado');
  });

  it('BR-004-10: a day with no list has dashes, said as "sem dado", and no figures', async () => {
    page();
    await cards();

    expect(cellsOf('22/11/2026').slice(2, 7)).toEqual(Array(5).fill('—sem dado'));
    expect(await card('22/11/2026')).not.toHaveTextContent('Linhas');
  });

  it('BR-004-04: a refused list shows its day and rows, and no counts', async () => {
    page();

    const item = await card('16/11/2026');
    expect(item).toHaveTextContent('Lista gerada em16/11/2026');
    expect(item).toHaveTextContent('Linhas9.760');
    expect(item).not.toHaveTextContent('Novos');
    expect(cellsOf('16/11/2026').slice(2, 7)).toEqual([
      '16/11/2026',
      '9.760',
      '—sem dado',
      '—sem dado',
      '—sem dado',
    ]);
  });

  it('BR-004-20: marks a blocked collection and says why, as a warning on an applied list', async () => {
    page();

    const item = await card('18/11/2026');
    expect(within(item).getByText('Bloqueado')).toBeVisible();
    expect(item).toHaveTextContent('Coleta interrompida: a Caixa pediu verificação.');
    expect(row('18/11/2026')).toHaveTextContent('Bloqueado');
  });

  it('BR-004-20: marks a block on the list download, and explains that one, in the card and the table', async () => {
    bff.routes[LIST(1)] = {
      body: pageOf([
        emptyDay('2026-11-12', {
          outcome: 'FAILED',
          blocked: true,
          failureReasons: ['CHALLENGE_PAGE', 'LIST_BLOCKED'],
        }),
      ]),
    };
    const user = userEvent.setup();
    const { baseElement } = page();
    const item = await card('12/11/2026');
    const detail = row('12/11/2026').nextElementSibling as HTMLElement;

    expect(within(item).getByText('Bloqueado')).toBeVisible();
    expect(within(item).getByText('Falhou')).toBeVisible();
    expect(cellsOf('12/11/2026').at(-1)).toBe('Bloqueado');
    for (const place of [item, detail]) {
      expect(place).toHaveTextContent(
        'Download da lista: a Caixa bloqueou o acesso, e a importação não tentou de novo no mesmo dia.',
      );
      expect(place.textContent?.match(/Download da lista/g)).toHaveLength(1);
      expect(place).not.toHaveTextContent('A lista foi aplicada');
      expect(place).not.toHaveTextContent('Coleta interrompida');
    }

    await user.click(within(item).getByRole('button', { name: /^Ver motivos/ }));
    expect(
      within(item)
        .getAllByRole('listitem')
        .map((reason) => reason.textContent),
    ).toEqual([
      'Download da lista: a Caixa bloqueou o acesso, e a importação não tentou de novo no mesmo dia.',
      'A Caixa pediu verificação contra acesso automatizado.',
    ]);
    expect(await axe(baseElement)).toHaveNoViolations();
  });

  it('BR-004-03: a no-update day is no failure: it tells no reason', async () => {
    page();

    expect(await card('22/11/2026')).not.toHaveTextContent('Motivos da falha');
    expect(within(await card('22/11/2026')).queryByRole('button')).not.toBeInTheDocument();
  });

  it('BR-004-27: opens and closes the failure reasons, by catalogue text and never by code', async () => {
    // #387: only the runs that carry the codes looked for below, so the axe pass stays small
    bff.routes[LIST(1)] = {
      body: pageOf(runs.filter((run) => ['2026-11-19', '2026-11-16'].includes(run.brasiliaDate))),
    };
    const user = userEvent.setup();
    const { baseElement } = page();
    const item = await card('19/11/2026');
    await card('16/11/2026'); // TRUNCATED_LIST is its code: absent, the check below proves nothing
    const toggle = within(item).getByRole('button', {
      name: 'Ver motivos da importação de 19/11/2026',
    });
    expect(toggle).toHaveTextContent('Ver motivos');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(item).toHaveTextContent('Motivos da falha');
    expect(within(item).queryByRole('list')).not.toBeInTheDocument();
    const region = document.getElementById(toggle.getAttribute('aria-controls') as string);
    expect(region).toHaveTextContent(
      'Download da lista: tempo esgotado. Não foi possível obter a lista da Caixa durante o dia. Nada foi alterado.',
    );

    await user.click(toggle);

    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveAccessibleName('Ocultar motivos da importação de 19/11/2026');
    expect(toggle).toHaveTextContent('Ocultar motivos');
    expect(
      within(item)
        .getAllByRole('listitem')
        .map((reason) => reason.textContent),
    ).toEqual([
      'Download da lista: tempo esgotado.',
      'Não foi possível obter a lista da Caixa durante o dia. Nada foi alterado.',
    ]);
    expect(await axe(baseElement)).toHaveNoViolations();
    expect(baseElement).not.toHaveTextContent(/TIMEOUT|LIST_UNREACHABLE|TRUNCATED_LIST/);

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  it('has the same reasons button under the table row', async () => {
    const user = userEvent.setup();
    page();
    await cards();
    const detail = row('19/11/2026').nextElementSibling as HTMLElement;
    const toggle = within(detail).getByRole('button', {
      name: 'Ver motivos da importação de 19/11/2026',
      hidden: true,
    });

    await user.click(toggle);

    expect(within(detail).getAllByRole('listitem', { hidden: true })).toHaveLength(2);
  });

  it('SC-15: a code or a result the catalogue does not know reads as fixed text', async () => {
    bff.routes[LIST(1)] = {
      body: pageOf([
        emptyDay('2026-11-19', {
          outcome: 'FAILED',
          failureReasons: ['MongoServerError', 'TypeError'],
        }),
        emptyDay('2026-11-18', { outcome: 'SOMETHING_NEW' }),
        emptyDay('2026-11-17', { outcome: 'FAILED' }),
      ]),
    };
    const { baseElement } = page();

    // two unknown codes say the same sentence once
    expect(await card('19/11/2026')).toHaveTextContent('Erro interno durante a importação.');
    expect((await card('19/11/2026')).textContent?.match(/Erro interno/g)).toHaveLength(1);
    expect(within(await card('18/11/2026')).getByText('Resultado desconhecido')).toBeVisible();
    expect(await card('17/11/2026')).toHaveTextContent('Erro interno durante a importação.');
    expect(baseElement).not.toHaveTextContent(/MongoServerError|TypeError|SOMETHING_NEW/);
  });

  it('AR-22: a time on another day than the run’s own carries its date', async () => {
    bff.routes[LIST(1)] = {
      body: pageOf([
        importRun({ brasiliaDate: '2026-11-17', endedAt: '2026-11-18T03:10:00.000Z' }),
      ]),
    };
    page();

    expect(await card('17/11/2026')).toHaveTextContent('06:03–18/11/2026 00:10');
  });

  it('is read-only: no button but the reasons', async () => {
    page();
    await cards();

    for (const button of screen.getAllByRole('button')) {
      expect(button).toHaveTextContent('Ver motivos');
    }
  });
});

describe('the states of the list (DS-19)', () => {
  it.each(['light', 'dark'] as const)(
    'loading: skeletons under the real headings, and passes axe (%s)',
    async (scheme) => {
      bff.routes[LIST(1)] = () => new Promise(() => undefined);
      const { baseElement } = page(scheme);

      expect(screen.getByRole('status')).toHaveTextContent('Carregando importações');
      // no time is on screen yet
      expect(screen.queryByText('Horário de Brasília.')).not.toBeInTheDocument();
      expect(screen.getByRole('heading', { level: 1, name: 'Importações' })).toBeVisible();
      expect(within(table()).getAllByRole('columnheader', { hidden: true })).toHaveLength(9);
      expect(screen.queryByRole('list', { name: CAPTION })).not.toBeInTheDocument();
      expect(baseElement.querySelectorAll('.MuiSkeleton-root').length).toBeGreaterThan(10);
      expect(await axe(baseElement)).toHaveNoViolations();
    },
  );

  it.each(['light', 'dark'] as const)(
    'empty: says when the first appears, with no action, and passes axe (%s)',
    async (scheme) => {
      bff.routes[LIST(1)] = { body: pageOf([]) };
      const { baseElement } = page(scheme);

      expect(
        await screen.findByRole('heading', { name: 'Nenhuma importação registrada ainda' }),
      ).toBeVisible();
      expect(baseElement).toHaveTextContent('depois da execução diária');
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
      expect(await axe(baseElement)).toHaveNoViolations();
    },
  );

  it.each(['light', 'dark'] as const)(
    'error: the catalogue text of the code, which reads again, and passes axe (%s)',
    async (scheme) => {
      bff.routes[LIST(1)] = refusal('INTERNAL_ERROR', 500);
      const user = userEvent.setup();
      const { baseElement } = page(scheme);

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('Não foi possível carregar as importações');
      expect(alert).toHaveTextContent('Ocorreu um erro no servidor.');
      expect(alert).toHaveTextContent('Código INTERNAL_ERROR');
      expect(await axe(baseElement)).toHaveNoViolations();

      bff.routes[LIST(1)] = { body: pageOf(runs) };
      await user.click(screen.getByRole('button', { name: 'Tentar novamente' }));
      expect(await cards()).toBeVisible();
    },
  );

  it('an answer of the wrong shape is the error state, with no code', async () => {
    bff.routes[LIST(1)] = { body: { items: [{ brasiliaDate: 1 }], total: 1 } };
    page();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Não foi possível carregar as importações');
    expect(alert).not.toHaveTextContent('Código');
  });

  it('BR-004-28: the API’s refusal shows the access-restricted screen', async () => {
    bff.routes[LIST(1)] = refusal('FORBIDDEN', 403);
    page();

    expect(await screen.findByRole('heading', { level: 1, name: 'Acesso restrito' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Importações' })).not.toBeInTheDocument();
  });
});

describe('pagination (AR-35)', () => {
  const many = Array.from({ length: 20 }, (_, index) =>
    emptyDay(`2026-10-${String(30 - index).padStart(2, '0')}`),
  );

  beforeEach(() => {
    bff.routes[LIST(1)] = { body: pageOf(many, 87) };
    bff.routes[LIST(2)] = { body: pageOf([importRun()], 87, 2) };
  });

  it('shows the range and moves with the page numbers of the table', async () => {
    const user = userEvent.setup();
    page();
    await cards();
    expect(screen.getAllByText('1–20 de 87 importações')).toHaveLength(2);

    // the table's own pager, inside its card
    await user.click(screen.getByRole('button', { name: 'Ir para a página 2', hidden: true }));

    expect((await screen.findAllByText('21–21 de 87 importações')).length).toBeGreaterThan(0);
    expect(bff.calls.at(-1)?.path).toBe('/api/admin/import-runs?page=2&pageSize=20');
  });

  it('moves one page at a time below the cards', async () => {
    const user = userEvent.setup();
    page();
    await cards();
    expect(screen.getByText('Página 1 de 5')).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Próxima página' }));

    expect(await screen.findByText('Página 2 de 5')).toBeVisible();
  });

  it('is not shown for a single page', async () => {
    bff.routes[LIST(1)] = { body: pageOf(runs) };
    page();
    await cards();

    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });
});
