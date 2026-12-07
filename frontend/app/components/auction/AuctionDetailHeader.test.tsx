import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { auctionRecord } from '@/test/auction-record';
import { axe, renderWithProviders } from '@/test/render';
import AuctionDetailHeader from './AuctionDetailHeader';

// #145: the reminder dialog's date field is its own chunk (next/dynamic), fetched when the dialog
// opens. Loading it once here is the state of a browser that has it: the dialog's tests read the
// field, not the first fetch.
beforeAll(async () => {
  await import('@/app/components/DateField');
});

const env = vi.hoisted(() => ({
  toggleFavorite: vi.fn(),
  favorites: [] as string[],
  signedIn: true,
  createReminder: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/auction/1444400000001',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/app/contexts/AuthContext', () => ({
  useAuth: () => ({ role: 'free', isAuthenticated: env.signedIn }),
}));
vi.mock('@/app/contexts/RemindersContext', () => ({
  useReminders: () => ({
    hasReminderForAuction: () => false,
    getReminderForAuction: () => undefined,
    createReminder: env.createReminder,
    deleteReminder: vi.fn(),
  }),
}));
vi.mock('@/app/contexts/FavoritesContext', () => ({
  useFavorites: () => ({
    isFavorite: (code: string) => env.favorites.includes(code),
    toggleFavorite: env.toggleFavorite,
  }),
}));

beforeEach(() => {
  env.toggleFavorite.mockReset();
  env.favorites = [];
  env.signedIn = true;
  env.createReminder.mockReset().mockResolvedValue({});
  window.history.replaceState(null, '', '/auction/1444400000001?returnUrl=https://other.test');
});

// SPEC-005 frame "Imóvel ativo": identity and actions. BR-005-02: the heart is always offered.
describe('AuctionDetailHeader', { timeout: 30_000 }, () => {
  // BR-005-18, BR-005-22: the street and the zip code, under the heading; never blank
  it('gives the street and the zip code under the heading, formatted NNNNN-NNN', () => {
    renderWithProviders(
      <AuctionDetailHeader
        auction={auctionRecord({
          address: {
            street: 'Rua das Flores, 100',
            neighborhood: 'Ponta Negra',
            city: 'Natal',
            state: 'RN',
            zipcode: '59090000',
          },
        })}
      />,
    );

    expect(screen.getByText(/Endereço:/)).toHaveTextContent(
      'Endereço: Rua das Flores, 100 · CEP 59090-000',
    );
  });

  // BR-005-22: a part Caixa did not publish is said so (the BR-005-20 "Não informado" pattern), never
  // hidden.
  it('says which part of a partial address Caixa did not publish (BR-005-22)', () => {
    const { rerender } = renderWithProviders(
      <AuctionDetailHeader
        auction={auctionRecord({ address: { city: 'Natal', state: 'RN', zipcode: '59090-000' } })}
      />,
    );
    expect(screen.getByText(/Endereço:/)).toHaveTextContent(
      'Endereço: Logradouro não informado · CEP 59090-000',
    );

    rerender(
      <AuctionDetailHeader
        auction={auctionRecord({ address: { city: 'Natal', state: 'RN', street: 'Rua A, 1' } })}
      />,
    );
    expect(screen.getByText(/Endereço:/)).toHaveTextContent(
      'Endereço: Rua A, 1 · CEP ainda não disponível',
    );
  });

  it('says each part is missing when neither the street nor the zip code is known, never a blank (BR-005-20, BR-005-22)', () => {
    const { rerender } = renderWithProviders(
      <AuctionDetailHeader auction={auctionRecord({ address: null })} />,
    );
    expect(screen.getByText(/Endereço:/)).toHaveTextContent(
      'Endereço: Logradouro não informado · CEP ainda não disponível',
    );

    rerender(
      <AuctionDetailHeader
        auction={auctionRecord({ address: { city: 'Natal', state: 'RN', street: ' ' } })}
      />,
    );
    expect(screen.getByText(/Endereço:/)).toHaveTextContent(
      'Endereço: Logradouro não informado · CEP ainda não disponível',
    );
  });

  it('shows the street as text and never as markup (SC-17)', () => {
    renderWithProviders(
      <AuctionDetailHeader
        auction={auctionRecord({
          address: { street: '<img src=x onerror=alert(1)> Rua A', city: 'Natal', state: 'RN' },
        })}
      />,
    );

    expect(screen.getByText(/Endereço:/)).toHaveTextContent('<img src=x onerror=alert(1)> Rua A');
    expect(document.querySelector('img[src="x"]')).toBeNull();
  });

  it('names the property by type, neighbourhood and city, over the code and modalidade', () => {
    renderWithProviders(
      <AuctionDetailHeader
        auction={auctionRecord({
          address: { neighborhood: 'Nova Parnamirim', city: 'Parnamirim', state: 'RN' },
        })}
      />,
    );

    expect(
      screen.getByRole('heading', { level: 1, name: 'Casa em Nova Parnamirim, Parnamirim/RN' }),
    ).toBeVisible();
    expect(screen.getByText('Imóvel nº 1444400000001 · Leilão SFI')).toBeVisible();
  });

  it('leaves the modalidade out when the API listed no phase', () => {
    renderWithProviders(
      <AuctionDetailHeader auction={auctionRecord({ phases: [], currentPhase: null })} />,
    );

    expect(screen.getByText('Imóvel nº 1444400000001')).toBeVisible();
  });

  it('links the first breadcrumb to /search and never reads the address (#130)', () => {
    renderWithProviders(<AuctionDetailHeader auction={auctionRecord()} />);

    const nav = screen.getByRole('navigation', { name: 'Você está em' });
    expect(screen.getByRole('link', { name: 'Buscar imóveis' })).toHaveAttribute('href', '/search');
    expect(nav).not.toHaveTextContent('other.test');
    expect(
      screen.getByText('Casa em Ponta Negra, Natal/RN', { selector: '[aria-current]' }),
    ).toBeVisible();
  });

  it('adds to the favourites and leaves a visitor to the context (the account prompt)', async () => {
    const auction = auctionRecord();
    renderWithProviders(<AuctionDetailHeader auction={auction} />);

    const heart = screen.getByRole('button', { name: 'Adicionar aos favoritos' });
    expect(heart).toHaveAttribute('aria-pressed', 'false');
    await userEvent.setup().click(heart);

    expect(env.toggleFavorite).toHaveBeenCalledWith(auction);
  });

  it('offers to remove a property that is already a favourite', () => {
    env.favorites = ['1444400000001'];
    renderWithProviders(<AuctionDetailHeader auction={auctionRecord()} />);

    expect(screen.getByRole('button', { name: 'Remover dos favoritos' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('shows no simulation or legal-analysis action: they have no destination yet', () => {
    renderWithProviders(<AuctionDetailHeader auction={auctionRecord()} />);

    expect(screen.queryByText(/Simular/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Análise jurídica/)).not.toBeInTheDocument();
  });

  // SPEC-005 BR-005-02, BR-005-26, owner decision i: "Criar lembrete" is for a property for sale
  describe('"Criar lembrete"', () => {
    it('opens the reminder form, starting an hour before the current round', async () => {
      renderWithProviders(<AuctionDetailHeader auction={auctionRecord()} />);

      await userEvent.click(screen.getByRole('button', { name: 'Criar lembrete' }));

      expect(screen.getByRole('dialog', { name: 'Criar Lembrete' })).toBeVisible();
      expect(
        within(screen.getByRole('dialog', { name: 'Criar Lembrete' })).getByText(
          'Casa em Ponta Negra, Natal/RN',
        ),
      ).toBeVisible();
      // 13:00 UTC is 10:00 in Brasília; the form starts at 09:00 (AR-23)
      expect(
        (await screen.findByRole('group', { name: /Data e hora do lembrete/ })).querySelector(
          'input',
        ),
      ).toHaveValue('09/12/2026 09:00');
      await userEvent.click(screen.getByRole('button', { name: 'Criar Lembrete' }));
      expect(env.createReminder).toHaveBeenCalledWith(
        expect.objectContaining({
          auctionId: '1444400000001',
          scheduledAt: '2026-12-09T12:00:00.000Z',
        }),
      );
    });

    it('starts with no date when the property has no round date: the person picks one', async () => {
      renderWithProviders(
        <AuctionDetailHeader
          auction={auctionRecord({ currentRound: { label: 'Venda direta', date: null } })}
        />,
      );

      await userEvent.click(screen.getByRole('button', { name: 'Criar lembrete' }));
      await userEvent.click(screen.getByRole('button', { name: 'Criar Lembrete' }));

      expect(screen.getByRole('alert')).toHaveTextContent('Selecione a data e hora do lembrete');
      expect(env.createReminder).not.toHaveBeenCalled();
    });

    it('is offered to a visitor, who gets the account prompt and nothing is saved', async () => {
      env.signedIn = false;
      renderWithProviders(<AuctionDetailHeader auction={auctionRecord()} />);

      await userEvent.click(screen.getByRole('button', { name: 'Criar lembrete' }));

      expect(await screen.findByRole('dialog', { name: 'Entre ou crie sua conta' })).toBeVisible();
      expect(screen.queryByRole('dialog', { name: 'Criar Lembrete' })).not.toBeInTheDocument();
      expect(env.createReminder).not.toHaveBeenCalled();
    });

    it('is not offered for a property no longer for sale, which keeps the heart', () => {
      renderWithProviders(<AuctionDetailHeader auction={auctionRecord({ active: false })} />);

      expect(screen.queryByRole('button', { name: /lembrete/i })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Adicionar aos favoritos' })).toBeVisible();
      expect(screen.queryByText(/Simular/)).not.toBeInTheDocument();
    });
  });

  it('passes axe', async () => {
    const { container } = renderWithProviders(<AuctionDetailHeader auction={auctionRecord()} />);
    expect(await axe(container)).toHaveNoViolations();
  });
});
