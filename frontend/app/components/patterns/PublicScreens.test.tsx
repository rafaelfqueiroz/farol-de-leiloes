import InfoOutlined from '@mui/icons-material/InfoOutlined';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axe, renderWithProviders } from '@/test/render';
import { AuthFormPage, LoadingScreen, ResultScreen } from './PublicScreens';

describe('AuthFormPage', () => {
  it.each(['light', 'dark'] as const)(
    'renders the logo, one h1 with its summary and the form inside a main (%s)',
    async (scheme) => {
      const { container } = renderWithProviders(
        <AuthFormPage title="Entrar" summary="Entre para acessar sua conta">
          <button type="button">Enviar</button>
        </AuthFormPage>,
        { scheme },
      );

      expect(screen.getByRole('main')).toBeInTheDocument();
      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
      expect(screen.getByRole('heading', { level: 1, name: 'Entrar' })).toBeInTheDocument();
      expect(screen.getByText('Entre para acessar sua conta')).toBeInTheDocument();
      expect(screen.getByRole('img', { name: /farol dos leilões/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Enviar' })).toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it('keeps the width narrow', () => {
    renderWithProviders(<AuthFormPage title="Entrar">conteúdo</AuthFormPage>);

    expect(getComputedStyle(screen.getByRole('main')).maxWidth).toBe('480px');
  });
});

describe('ResultScreen', () => {
  it.each(['light', 'dark'] as const)(
    'renders the icon, one h1, the text and the action inside a main (%s)',
    async (scheme) => {
      const { container } = renderWithProviders(
        <ResultScreen tone="success" icon={InfoOutlined} title="Tudo certo" description="Texto">
          <button type="button">Seguir</button>
        </ResultScreen>,
        { scheme },
      );

      expect(screen.getByRole('main')).toBeInTheDocument();
      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
      expect(screen.getByRole('heading', { level: 1, name: 'Tudo certo' })).toBeInTheDocument();
      expect(screen.getByText('Texto')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Seguir' })).toBeInTheDocument();
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it('shows a spinner in place of the icon while loading', () => {
    renderWithProviders(<ResultScreen loading title="Verificando" />);

    expect(screen.getByRole('heading', { level: 1, name: 'Verificando' })).toBeInTheDocument();
    expect(document.querySelector('.MuiCircularProgress-root')).toBeInTheDocument();
  });
});

// SPEC-008 (frames F5a-F5d): the page of an unsubscribe link has the logo above the card and the
// legal links under it, and titles that keep "e-mail" on one line.
describe('ResultScreen with the logo and the footer', () => {
  it('shows neither unless asked', () => {
    renderWithProviders(<ResultScreen title="Um" />);

    expect(screen.queryByRole('img', { name: 'Farol dos Leilões' })).not.toBeInTheDocument();
    expect(screen.queryByRole('contentinfo')).not.toBeInTheDocument();
  });

  it('shows the lockup and the site footer', async () => {
    const { container } = renderWithProviders(<ResultScreen title="Um" brand footer />);

    expect(screen.getByRole('contentinfo')).toBeInTheDocument();
    expect(container.querySelector('main svg')).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveTextContent('Farol dos Leilões');
    expect(await axe(container)).toHaveNoViolations();
  });

  // a screen that replaces a loading screen after the person asked for it again
  it('puts the focus on its title as it arrives, when asked to', () => {
    renderWithProviders(<ResultScreen title="Um" focusTitle focusOnArrival />);

    expect(screen.getByRole('heading', { level: 1, name: 'Um' })).toHaveFocus();
  });

  it('takes a title with markup, and moves focus by the key of the state, not on each render', () => {
    const view = (key: string) => (
      <ResultScreen
        title={
          <>
            Por <span>e-mail</span>
          </>
        }
        focusKey={key}
        focusTitle
      >
        <button type="button">Seguir</button>
      </ResultScreen>
    );
    const { rerender } = renderWithProviders(view('a'));
    const button = screen.getByRole('button', { name: 'Seguir' });
    button.focus();

    rerender(view('a'));
    expect(button).toHaveFocus();

    rerender(view('b'));
    expect(screen.getByRole('heading', { level: 1, name: 'Por e-mail' })).toHaveFocus();
  });
});

describe('ResultScreen waiting variant (SPEC-012)', () => {
  it.each(['light', 'dark'] as const)(
    'shows the spinner, the text and a polite live status that exists from the first render (%s)',
    async (scheme) => {
      const { container } = renderWithProviders(
        <ResultScreen
          loading
          title="Aguardando confirmação do pagamento"
          description="Você não precisa recarregar a página."
          liveStatus="Conferindo automaticamente a cada poucos segundos."
        >
          <button type="button">Ir para a busca</button>
        </ResultScreen>,
        { scheme },
      );

      const status = screen.getByRole('status');
      expect(status).toHaveTextContent('Conferindo automaticamente a cada poucos segundos.');
      expect(status).toHaveAttribute('aria-live', 'polite');
      expect(document.querySelector('.MuiCircularProgress-root')).toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it('moves focus to the new title when the state changes, never on the first render', () => {
    const { rerender } = renderWithProviders(
      <ResultScreen loading title="Aguardando" focusTitle />,
    );
    const first = screen.getByRole('heading', { level: 1, name: 'Aguardando' });
    expect(first).not.toHaveFocus();

    rerender(<ResultScreen icon={InfoOutlined} title="Pagamento confirmado" focusTitle />);

    expect(screen.getByRole('heading', { level: 1, name: 'Pagamento confirmado' })).toHaveFocus();
  });

  it('leaves focus alone when focusTitle is off', () => {
    const { rerender } = renderWithProviders(<ResultScreen title="Um" />);
    rerender(<ResultScreen title="Dois" />);

    expect(screen.getByRole('heading', { level: 1, name: 'Dois' })).not.toHaveFocus();
  });
});

describe('LoadingScreen', () => {
  it('exposes a visually hidden h1 next to the spinner and passes axe', async () => {
    const { container } = renderWithProviders(<LoadingScreen title="Autenticando…" />);

    expect(screen.getByRole('main')).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1, name: 'Autenticando…' })).toBeInTheDocument();
    expect(document.querySelector('.MuiCircularProgress-root')).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });
});
