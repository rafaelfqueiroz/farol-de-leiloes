import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuctionRecord } from '@/lib/auction';
import { auctionRecord } from '@/test/auction-record';
import { axe, renderWithProviders } from '@/test/render';
import AuctionDetail from './AuctionDetail';

const env = vi.hoisted(() => ({ user: null as { _id: string } | null }));
vi.mock('@/app/contexts/FavoritesContext', () => ({
  useFavorites: () => ({ isFavorite: () => false, toggleFavorite: vi.fn() }),
}));
vi.mock('@/app/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: env.user,
    loading: false,
    role: 'free',
    isAuthenticated: env.user !== null,
  }),
}));
vi.mock('@/app/contexts/RemindersContext', () => ({
  useReminders: () => ({
    hasReminderForAuction: () => false,
    getReminderForAuction: () => undefined,
    createReminder: vi.fn(),
    deleteReminder: vi.fn(),
  }),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/auction/1444400000001',
  useSearchParams: () => new URLSearchParams(),
}));

beforeEach(() => {
  env.user = null;
});

const CAIXA =
  'https://venda-imoveis.caixa.gov.br/sistema/detalhe-imovel.asp?hdnimovel=1444400000001';

const COLLECTED: Partial<AuctionRecord> = {
  detailsCollectedAt: '2026-11-30T09:00:00.000Z',
  detailsUrl: CAIXA,
  photoUrls: ['https://files.example.test/a.jpg', 'https://files.example.test/b.jpg'],
  description: 'Casa com 2 quartos.',
  paymentMethods: ['OWN_RESOURCES', 'FGTS'],
  expenseRules: [
    { type: 'Tributos (IPTU)', description: 'Sob responsabilidade do comprador.' },
    { type: 'Condomínio', description: 'Limitado a 10% da avaliação.' },
  ],
  rounds: [
    {
      label: '1º Leilão',
      minimumPrice: '187500.00',
      date: '2026-12-09T13:00:00.000Z',
      current: true,
      past: false,
    },
    {
      label: '2º Leilão',
      minimumPrice: '140000.00',
      date: '2026-12-22T13:00:00.000Z',
      current: false,
      past: false,
    },
  ],
  documents: {
    edital: {
      available: true,
      url: 'https://files.example.test/edital.pdf',
      retrievedAt: '2026-11-28T12:00:00.000Z',
    },
    matricula: { available: true, withheld: false, retrievedAt: '2026-11-28T12:00:00.000Z' },
  },
};

function renderPage(
  overrides: Partial<AuctionRecord> = {},
  lastUpdate: string | null = '2026-12-01T10:42:00.000Z',
) {
  return renderWithProviders(
    <AuctionDetail
      auction={auctionRecord({ ...COLLECTED, ...overrides })}
      lastUpdate={lastUpdate}
    />,
  );
}

const section = (name: string) =>
  screen.getByRole('heading', { level: 2, name }).closest('section') as HTMLElement;

// SPEC-005 property page frame (BR-005-18..28, DS-30). One h1, sections are h2.
describe('AuctionDetail', { timeout: 30_000 }, () => {
  it('shows an active property with every section and a heading outline h1 -> h2 (DS-15)', async () => {
    const { container } = renderPage({ occupancy: 'UNOCCUPIED' });

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Leilões',
      'Formas de pagamento',
      'Ocupação',
      'Despesas',
      'Descrição',
      'Documentos',
    ]);
    expect(screen.queryByText('Este imóvel não está mais à venda')).not.toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('shows the price from the current round, not the list price (#197)', () => {
    renderPage({
      currentMinimumPrice: '140000.00',
      discountPercent: '44.00',
      phases: [{ modality: 'SFI_AUCTION' }],
    });

    const panel = screen.getByRole('complementary', { name: 'Preço e leilão' });
    expect(within(panel).getByText('R$ 140.000,00')).toBeVisible();
    expect(within(panel).getByText('44,0% de desconto')).toBeVisible();
  });

  it('links Caixa only through the listing link of the price panel', () => {
    renderPage({
      detailsUrl: 'https://evil.example.test/x',
      editalUrl: 'https://evil.example.test/e',
    });

    const hrefs = screen.getAllByRole('link').map((a) => a.getAttribute('href'));
    expect(hrefs.some((href) => href?.includes('evil.example.test'))).toBe(false);
    expect(screen.queryByRole('link', { name: /site da Caixa/ })).not.toBeInTheDocument();
  });

  it('opens Caixa through caixaListingUrl, in a new tab', () => {
    renderPage();

    const link = screen.getByRole('link', { name: /Ver este imóvel no site da Caixa/ });
    expect(link).toHaveAttribute('href', CAIXA);
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('shows the payment methods: accepted and not accepted, in words (BR-005-18)', () => {
    renderPage();

    const payment = section('Formas de pagamento');
    expect(within(payment).getByText('Recursos próprios').parentElement).toHaveTextContent(
      'Aceita',
    );
    expect(within(payment).getByText('FGTS').parentElement).toHaveTextContent('Aceita');
    expect(within(payment).getByText('Financiamento').parentElement).toHaveTextContent(
      'Não aceita',
    );
  });

  it('three states of the payment methods: unknown, none published, values', () => {
    const { unmount } = renderPage({ paymentMethods: null });
    expect(within(section('Formas de pagamento')).getByText('Ainda não disponível')).toBeVisible();
    unmount();

    renderPage({ paymentMethods: [] });
    expect(within(section('Formas de pagamento')).getByText('Não informado')).toBeVisible();
    expect(within(section('Formas de pagamento')).queryByText('Aceita')).not.toBeInTheDocument();
  });

  it('shows the occupancy, and an unknown one as "Ocupação não informada", never as unoccupied (BR-005-27)', () => {
    const { unmount } = renderPage({ occupancy: 'OCCUPIED' });
    expect(within(section('Ocupação')).getByText('Ocupado')).toBeVisible();
    unmount();

    renderPage({ occupancy: null });
    const occupancy = section('Ocupação');
    expect(within(occupancy).getByText('Ocupação não informada')).toBeVisible();
    expect(within(occupancy).queryByText('Desocupado')).not.toBeInTheDocument();
  });

  it('shows the expense rules as Caixa wrote them, as text, once with the source (BR-005-20)', () => {
    renderPage({
      expenseRules: [{ type: 'Condomínio', description: '<b>comprador</b> paga' }],
    });

    const expenses = section('Despesas');
    expect(within(expenses).getByText('Condomínio')).toBeVisible();
    expect(within(expenses).getByText('<b>comprador</b> paga')).toBeVisible();
    expect(within(expenses).getByText('Texto publicado pela Caixa.')).toBeVisible();
  });

  it('says "Não informado" for IPTU and condominium when Caixa published none, and waits when unknown', () => {
    const { unmount } = renderPage({ expenseRules: [] });
    const none = section('Despesas');
    expect(within(none).getByText('Tributos (IPTU)')).toBeVisible();
    expect(within(none).getByText('Condomínio')).toBeVisible();
    expect(within(none).getAllByText('Não informado')).toHaveLength(2);
    unmount();

    renderPage({ expenseRules: null });
    expect(within(section('Despesas')).getByText('Ainda não disponível')).toBeVisible();
  });

  it('shows the description as plain text with its source, and "Não informado" without one (BR-005-18)', () => {
    const { unmount } = renderPage({ description: '<script>x</script> Casa' });
    expect(within(section('Descrição')).getByText('<script>x</script> Casa')).toBeVisible();
    unmount();

    renderPage({ description: null });
    expect(within(section('Descrição')).getByText('Não informado')).toBeVisible();
  });

  it('opens the edital from the copy we keep, with the date (BR-005-21)', () => {
    renderPage();

    const documents = section('Documentos');
    expect(within(documents).getByText('Edital')).toBeVisible();
    expect(documents).toHaveTextContent('Copiado em 28/11/2026');
    expect(within(documents).getByRole('link', { name: /Abrir edital/ })).toHaveAttribute(
      'href',
      'https://files.example.test/edital.pdf',
    );
  });

  it('lists the matrícula after the edital with a button, never a link, and tells a visitor to sign in (BR-005-28)', () => {
    renderPage();

    const documents = section('Documentos');
    expect(within(documents).getByText('Matrícula')).toBeVisible();
    expect(within(documents).getByRole('button', { name: /Abrir matrícula/ })).toBeVisible();
    expect(within(documents).getAllByRole('link')).toHaveLength(1);
    expect(documents).toHaveTextContent('Para abrir a matrícula, entre na sua conta.');
  });

  it('gives a signed-in account the matrícula button with no sign-in hint', () => {
    env.user = { _id: 'u1' };
    renderPage();

    const documents = section('Documentos');
    expect(within(documents).getByRole('button', { name: /Abrir matrícula/ })).toBeVisible();
    expect(documents).not.toHaveTextContent('entre na sua conta');
  });

  it('says Caixa published no matrícula, with no button, while the edital stays (BR-005-21)', () => {
    renderPage({
      documents: {
        edital: auctionRecord(COLLECTED).documents.edital,
        matricula: { available: false, withheld: false, retrievedAt: null },
      },
    });

    const documents = section('Documentos');
    expect(
      within(documents).getByText('A Caixa não publicou a matrícula deste imóvel'),
    ).toBeVisible();
    expect(within(documents).queryByRole('button')).not.toBeInTheDocument();
    expect(within(documents).getByRole('link', { name: /Abrir edital/ })).toBeVisible();
  });

  // BR-005-21, BR-005-28, SC-18: a legacy copy exists but the API does not link it; the page does not claim
  // Caixa did not publish it, and it offers no button.
  it('says the matrícula is unavailable for now, not that Caixa did not publish it, when a legacy copy is withheld', () => {
    renderPage({
      documents: {
        edital: auctionRecord(COLLECTED).documents.edital,
        matricula: { available: false, withheld: true, retrievedAt: null },
      },
    });

    const documents = section('Documentos');
    expect(within(documents).getByText('Matrícula indisponível no momento')).toBeVisible();
    expect(documents).not.toHaveTextContent('A Caixa não publicou a matrícula');
    expect(within(documents).queryByRole('button')).not.toBeInTheDocument();
    expect(within(documents).getByRole('link', { name: /Abrir edital/ })).toBeVisible();
  });

  // BR-005-22: details not collected yet win over a withheld copy; the documents say "not yet
  // available", never "unavailable for now".
  it('shows "Ainda não disponível" for the documents, not the withheld text, while details are pending', () => {
    renderPage({
      detailsCollectedAt: null,
      documents: {
        edital: auctionRecord(COLLECTED).documents.edital,
        matricula: { available: false, withheld: true, retrievedAt: null },
      },
    });

    const documents = section('Documentos');
    expect(within(documents).getByText('Ainda não disponível')).toBeVisible();
    expect(documents).not.toHaveTextContent('Matrícula indisponível no momento');
  });

  it('says the edital is not published when details were collected and there is none', () => {
    renderPage({
      documents: {
        edital: { available: false, url: null, retrievedAt: null },
        matricula: { available: false, withheld: false, retrievedAt: null },
      },
    });

    const documents = section('Documentos');
    expect(within(documents).getByText('A Caixa não publicou o edital deste imóvel')).toBeVisible();
    expect(
      within(documents).getByText('A Caixa não publicou a matrícula deste imóvel'),
    ).toBeVisible();
    expect(within(documents).queryByRole('link')).not.toBeInTheDocument();
  });

  it('offers the matrícula for a property off sale too: it is a document, not an action on a sale', () => {
    renderPage({ active: false, available: false, currentRound: null });

    expect(
      within(section('Documentos')).getByRole('button', { name: /Abrir matrícula/ }),
    ).toBeVisible();
  });

  it('offers "Criar lembrete" for a property for sale and not for one off sale (owner decision i)', () => {
    const { unmount } = renderPage();
    expect(screen.getByRole('button', { name: 'Criar lembrete' })).toBeVisible();
    unmount();

    renderPage({ active: false, available: false, currentRound: null });
    expect(screen.queryByRole('button', { name: 'Criar lembrete' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Adicionar aos favoritos' })).toBeVisible();
  });

  it('shows a property with details pending as "Ainda não disponível" everywhere, with an info notice (BR-005-22)', async () => {
    const { container } = renderWithProviders(
      <AuctionDetail
        auction={auctionRecord({
          detailsUrl: CAIXA,
          detailsCollectedAt: null,
          rounds: null,
          paymentMethods: null,
          expenseRules: null,
          occupancy: null,
          description: 'Casa, 2 quartos.',
        })}
        lastUpdate={null}
      />,
    );

    expect(
      screen.getByText('Os detalhes deste imóvel ainda estão sendo coletados. Volte em breve.'),
    ).toBeVisible();
    for (const name of ['Leilões', 'Formas de pagamento', 'Despesas', 'Documentos']) {
      expect(within(section(name)).getByText('Ainda não disponível')).toBeVisible();
    }
    expect(within(section('Ocupação')).getByText('Ocupação não informada')).toBeVisible();
    expect(
      within(section('Descrição')).getByText(
        'Texto curto da lista da Caixa; a descrição completa chega com os detalhes.',
      ),
    ).toBeVisible();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('marks a property off sale, with its last data and the date we last saw it (BR-005-23)', async () => {
    const { container } = renderPage({
      active: false,
      available: false,
      currentRound: null,
      lastSeenAt: '2026-11-03T10:42:00.000Z',
      rounds: (COLLECTED.rounds ?? []).map((round) => ({ ...round, current: false, past: true })),
    });

    expect(screen.getByText('Este imóvel não está mais à venda')).toBeVisible();
    expect(
      screen.getByText('Este imóvel não está mais à venda').closest('[role]'),
    ).toHaveTextContent('são os últimos que coletamos, em 03/11/2026');
    expect(screen.getAllByText('Encerrado').length).toBeGreaterThan(0);
    expect(screen.getByText('Último lance mínimo')).toBeVisible();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('shows the photos gallery, or the placeholder with none', () => {
    const { unmount } = renderPage();
    expect(screen.getByRole('group', { name: 'Fotos do imóvel' })).toBeVisible();
    unmount();

    renderPage({ photoUrls: [] });
    expect(screen.getByText('Fotos ainda não disponíveis')).toBeVisible();
  });

  // BR-005-17, AC-16: the property page and the search page state the same last daily update
  it("states the last successful daily update, not the property's own date (BR-005-17, AC-16)", () => {
    renderPage({ updatedAt: '2026-11-15T10:00:00.000Z' });

    const panel = screen.getByRole('complementary', { name: 'Preço e leilão' });
    expect(within(panel).getByText(/Dados atualizados em/)).toHaveTextContent(
      'Dados atualizados em 01/12/2026 07:42 (horário de Brasília)',
    );
    expect(within(panel).queryByText(/15\/11\/2026/)).not.toBeInTheDocument();
  });

  it('leaves the daily update out when it could not be read, and never shows the property date in its place', () => {
    renderPage({ updatedAt: '2026-11-15T10:00:00.000Z' }, null);

    expect(screen.queryByText(/Dados atualizados em/)).not.toBeInTheDocument();
    expect(screen.queryByText(/15\/11\/2026/)).not.toBeInTheDocument();
  });

  it('keeps the off-sale date and the daily update apart, each on its own line (BR-005-23)', () => {
    renderPage({
      active: false,
      available: false,
      currentRound: null,
      lastSeenAt: '2026-11-03T10:42:00.000Z',
    });

    const panel = screen.getByRole('complementary', { name: 'Preço e leilão' });
    expect(within(panel).getByText(/Últimos dados coletados em/)).toHaveTextContent('03/11/2026');
    expect(within(panel).getByText(/Dados atualizados em/)).toHaveTextContent('01/12/2026');
  });

  it('shows the address under the heading, each part said missing with none (BR-005-18, BR-005-20, BR-005-22)', () => {
    const { unmount } = renderPage({
      address: { street: 'Rua das Flores, 100', city: 'Natal', state: 'RN', zipcode: '59090000' },
    });
    expect(screen.getByText(/Endereço:/)).toHaveTextContent(
      'Endereço: Rua das Flores, 100 · CEP 59090-000',
    );
    unmount();

    renderPage({ address: null });
    expect(screen.getByText(/Endereço:/)).toHaveTextContent(
      'Endereço: Logradouro não informado · CEP ainda não disponível',
    );
  });
});
