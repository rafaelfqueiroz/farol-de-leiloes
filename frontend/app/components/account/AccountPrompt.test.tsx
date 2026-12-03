import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { axe, renderWithProviders as render } from '@/test/render';
import AccountPrompt, { useAccountPrompt } from './AccountPrompt';

const env = vi.hoisted(() => ({ pathname: '/search', search: '' }));

vi.mock('next/navigation', () => ({
  usePathname: () => env.pathname,
  useSearchParams: () => new URLSearchParams(env.search),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

beforeEach(() => {
  env.pathname = '/search';
  env.search = '';
});

// TS-19. SPEC-005 BR-005-02, BR-005-03 (frame "Convite de conta").
describe('AccountPrompt', () => {
  it.each(['light', 'dark'] as const)(
    'is a labelled dialog with three actions, passing axe (%s)',
    async (scheme) => {
      render(<AccountPrompt open context="search" onClose={vi.fn()} />, { scheme });

      const dialog = await screen.findByRole('dialog', { name: 'Entre ou crie sua conta' });
      expect(dialog).toHaveAccessibleDescription(
        /você volta para esta busca com os mesmos filtros/,
      );
      expect(screen.getByRole('link', { name: 'Entrar' })).toBeVisible();
      expect(screen.getByRole('link', { name: 'Criar conta' })).toBeVisible();
      expect(screen.getByRole('button', { name: 'Agora não' })).toBeVisible();
      expect(await axe(document.body)).toHaveNoViolations();
    },
  );

  it.each([
    ['search', /esta busca com os mesmos filtros/],
    ['property', /você volta para este imóvel/],
    ['matricula', /matrícula traz nomes de pessoas.*você volta para este imóvel/],
    ['favorite', /Para favoritar imóveis você precisa de uma conta/],
    ['reminder', /Para criar lembretes você precisa de uma conta.*você volta para este imóvel/],
  ] as const)('words the %s context', async (context, text) => {
    render(<AccountPrompt open context={context} onClose={vi.fn()} />);

    expect(await screen.findByRole('dialog')).toHaveAccessibleDescription(text);
  });

  it('renders nothing while closed', () => {
    render(<AccountPrompt open={false} context="search" onClose={vi.fn()} />);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('carries the current path and query, escaped, as next on both links', async () => {
    env.pathname = '/search';
    env.search = 'city=S%C3%A3o+Paulo&type=house,apartment';
    render(<AccountPrompt open context="search" onClose={vi.fn()} />);

    const next = encodeURIComponent('/search?city=S%C3%A3o+Paulo&type=house%2Capartment');
    expect(await screen.findByRole('link', { name: 'Entrar' })).toHaveAttribute(
      'href',
      `/login?next=${next}`,
    );
    expect(screen.getByRole('link', { name: 'Criar conta' })).toHaveAttribute(
      'href',
      `/register?next=${next}`,
    );
  });

  it('sends no next when the address is not a page it may return to', async () => {
    env.pathname = '/api/x';
    render(<AccountPrompt open context="search" onClose={vi.fn()} />);

    expect(await screen.findByRole('link', { name: 'Entrar' })).toHaveAttribute('href', '/login');
    expect(screen.getByRole('link', { name: 'Criar conta' })).toHaveAttribute('href', '/register');
  });

  it('closes itself when the person lands on another page, instead of staying over the sign-in', async () => {
    const onClose = vi.fn();
    const { rerender } = render(<AccountPrompt open context="favorite" onClose={onClose} />);
    await screen.findByRole('dialog');
    expect(onClose).not.toHaveBeenCalled();

    // a change of the query alone is the same page
    env.search = 'state=RN';
    rerender(<AccountPrompt open context="favorite" onClose={onClose} />);
    expect(onClose).not.toHaveBeenCalled();

    env.pathname = '/login';
    rerender(<AccountPrompt open context="favorite" onClose={onClose} />);

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('"Agora não" and Esc close it', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<AccountPrompt open context="search" onClose={onClose} />);

    await user.click(await screen.findByRole('button', { name: 'Agora não' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

function Opener() {
  const { show, prompt } = useAccountPrompt();
  return (
    <>
      <button type="button" onClick={() => show('property')}>
        Favoritar
      </button>
      {prompt}
    </>
  );
}

describe('useAccountPrompt', () => {
  it('opens the dialog, traps focus in it, and returns focus to the opener when closed', async () => {
    const user = userEvent.setup();
    render(<Opener />);
    const opener = screen.getByRole('button', { name: 'Favoritar' });

    await user.click(opener);
    const dialog = await screen.findByRole('dialog', { name: 'Entre ou crie sua conta' });
    expect(dialog).toHaveAccessibleDescription(/você volta para este imóvel/);
    // Tab never leaves the dialog
    for (let i = 0; i < 5; i++) {
      await user.tab();
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
    }

    await user.click(screen.getByRole('button', { name: 'Agora não' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(opener).toHaveFocus());
  });
});
