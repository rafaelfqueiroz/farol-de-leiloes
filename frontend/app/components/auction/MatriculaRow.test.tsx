import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bumpAuthGeneration } from '@/lib/api-client';
import { axe, renderWithProviders } from '@/test/render';
import MatriculaRow from './MatriculaRow';

const env = vi.hoisted(() => ({
  user: null as { _id: string } | null,
  loading: false,
}));
vi.mock('@/app/contexts/AuthContext', () => ({
  useAuth: () => ({ user: env.user, loading: env.loading }),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/auction/9000000000011',
  useSearchParams: () => new URLSearchParams(),
}));

// The signed link is a made-up address on a reserved host (TS-27); the tests only look for it.
const SIGNED = 'https://private.example.test/matricula/abc.pdf?signature=SECRET-SIGNATURE';

function answer(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status });
}

function fakeTab() {
  return { opener: 'the-page' as unknown, location: { replace: vi.fn() }, close: vi.fn() };
}

const env2 = { fetch: vi.fn(), open: vi.fn(), tab: fakeTab() };

beforeEach(() => {
  env.user = { _id: 'u1' };
  env.loading = false;
  env2.tab = fakeTab();
  env2.fetch.mockReset();
  env2.open.mockReset().mockReturnValue(env2.tab);
  vi.stubGlobal('fetch', env2.fetch);
  vi.spyOn(window, 'open').mockImplementation(env2.open);
  window.localStorage.clear();
  window.sessionStorage.clear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const button = () => screen.getByRole('button', { name: /Abrir matrícula/ });

// SPEC-005 BR-005-28 (D-65), SC-18, SC-25: the matrícula opens from a link issued per click.
describe('MatriculaRow', { timeout: 30_000 }, () => {
  it('names the document and says when the copy was taken', () => {
    renderWithProviders(<MatriculaRow code="9000000000011" retrievedAt="2026-11-28T13:00:00Z" />);

    expect(screen.getByText('Matrícula')).toBeVisible();
    expect(screen.getByText('28/11/2026')).toBeVisible();
    expect(screen.queryByText(/entre na sua conta/)).not.toBeInTheDocument();
  });

  it('opens a blank tab in the click, then points it at the link the API issued', async () => {
    let release: (response: Response) => void = () => {};
    env2.fetch.mockReturnValue(new Promise<Response>((resolve) => (release = resolve)));
    renderWithProviders(<MatriculaRow code="9000000000011" retrievedAt={null} />);

    await userEvent.click(button());

    // popup blockers only allow a window opened inside the click, before the request answers
    expect(env2.open).toHaveBeenCalledWith('', '_blank');
    expect(env2.fetch).toHaveBeenCalledWith(
      '/api/auctions/9000000000011/matricula-link',
      expect.objectContaining({ credentials: 'same-origin' }),
    );
    expect(env2.tab.location.replace).not.toHaveBeenCalled();
    expect(button()).toHaveAttribute('aria-disabled', 'true');

    await act(async () => {
      release(answer(200, { url: SIGNED, expiresInSeconds: 60 }));
    });

    // the new tab does not get the page as its opener (SC-17), then it goes to the link
    expect(env2.tab.opener).toBeNull();
    expect(env2.tab.location.replace).toHaveBeenCalledWith(SIGNED);
    expect(env2.tab.close).not.toHaveBeenCalled();
    expect(button()).not.toHaveAttribute('aria-disabled');
  });

  it('keeps the link nowhere: not in the page, not in storage, not in a console call (SC-18)', async () => {
    const consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      vi.spyOn(console, method),
    );
    env2.fetch.mockResolvedValue(answer(200, { url: SIGNED, expiresInSeconds: 60 }));
    renderWithProviders(<MatriculaRow code="9000000000011" retrievedAt={null} />);

    await userEvent.click(button());

    expect(env2.tab.location.replace).toHaveBeenCalledOnce();
    expect(document.body.innerHTML).not.toContain('SECRET-SIGNATURE');
    expect(document.querySelectorAll('a[href]')).toHaveLength(0);
    expect(JSON.stringify({ ...window.localStorage, ...window.sessionStorage })).not.toContain(
      'SECRET-SIGNATURE',
    );
    for (const spy of consoleSpies) {
      expect(JSON.stringify(spy.mock.calls)).not.toContain('SECRET-SIGNATURE');
    }
  });

  it('asks again for a new link on every click and never reuses the first', async () => {
    env2.fetch
      .mockResolvedValueOnce(answer(200, { url: SIGNED, expiresInSeconds: 60 }))
      .mockResolvedValueOnce(
        answer(200, { url: 'https://private.example.test/second.pdf', expiresInSeconds: 60 }),
      );
    renderWithProviders(<MatriculaRow code="9000000000011" retrievedAt={null} />);

    await userEvent.click(button());
    await userEvent.click(button());

    expect(env2.fetch).toHaveBeenCalledTimes(2);
    expect(env2.tab.location.replace).toHaveBeenLastCalledWith(
      'https://private.example.test/second.pdf',
    );
  });

  it('does not ask twice while the first answer is awaited', async () => {
    env2.fetch.mockReturnValue(new Promise<Response>(() => {}));
    renderWithProviders(<MatriculaRow code="9000000000011" retrievedAt={null} />);

    await userEvent.click(button());
    await userEvent.click(button());

    expect(env2.fetch).toHaveBeenCalledOnce();
    expect(env2.open).toHaveBeenCalledOnce();
  });

  describe('a visitor (BR-005-28, BR-005-03)', () => {
    beforeEach(() => {
      env.user = null;
    });

    it('sees the action and is told to sign in, without a request or a tab', async () => {
      renderWithProviders(<MatriculaRow code="9000000000011" retrievedAt={null} />);

      expect(screen.getByText('Para abrir a matrícula, entre na sua conta.')).toBeVisible();
      await userEvent.click(button());

      const dialog = await screen.findByRole('dialog', { name: 'Entre ou crie sua conta' });
      expect(dialog).toHaveAccessibleDescription(/A matrícula traz nomes de pessoas/);
      expect(screen.getByRole('link', { name: 'Entrar' })).toHaveAttribute(
        'href',
        '/login?next=%2Fauction%2F9000000000011',
      );
      expect(env2.fetch).not.toHaveBeenCalled();
      expect(env2.open).not.toHaveBeenCalled();
    });
  });

  it('does nothing while the session is still being read', async () => {
    env.user = null;
    env.loading = true;
    renderWithProviders(<MatriculaRow code="9000000000011" retrievedAt={null} />);

    await userEvent.click(button());

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(env2.fetch).not.toHaveBeenCalled();
  });

  describe('when the link is refused', () => {
    it('invites a session that ended to sign in again, and closes the blank tab (401)', async () => {
      env2.fetch.mockResolvedValue(answer(401, { code: 'UNAUTHENTICATED', context: {} }));
      renderWithProviders(<MatriculaRow code="9000000000011" retrievedAt={null} />);

      await userEvent.click(button());

      expect(await screen.findByRole('dialog', { name: 'Entre ou crie sua conta' })).toBeVisible();
      expect(env2.tab.close).toHaveBeenCalledOnce();
      expect(env2.tab.location.replace).not.toHaveBeenCalled();
    });

    it('asks for the e-mail to be confirmed, pointing to the notice that resends it (403)', async () => {
      env2.fetch.mockResolvedValue(
        answer(403, { code: 'EMAIL_VERIFICATION_REQUIRED', context: {} }),
      );
      renderWithProviders(<MatriculaRow code="9000000000011" retrievedAt={null} />);

      await userEvent.click(button());

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('Confirme seu e-mail para abrir a matrícula');
      expect(alert).toHaveTextContent('Reenviar link');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(env2.tab.close).toHaveBeenCalledOnce();
    });

    it('does not ask for the e-mail on a 403 with another code', async () => {
      env2.fetch.mockResolvedValue(answer(403, { code: 'FORBIDDEN', context: {} }));
      renderWithProviders(<MatriculaRow code="9000000000011" retrievedAt={null} />);

      await userEvent.click(button());

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('Não foi possível abrir a matrícula. Tente de novo.');
      expect(alert).not.toHaveTextContent('Confirme seu e-mail');
      expect(env2.tab.close).toHaveBeenCalledOnce();
    });

    it('says to wait when the limit was reached (429)', async () => {
      env2.fetch.mockResolvedValue(answer(429, { code: 'TOO_MANY_REQUESTS', context: {} }));
      renderWithProviders(<MatriculaRow code="9000000000011" retrievedAt={null} />);

      await userEvent.click(button());

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Você abriu muitas matrículas em pouco tempo. Aguarde alguns minutos e tente de novo.',
      );
      expect(env2.tab.close).toHaveBeenCalledOnce();
    });

    it('says the property is gone (404)', async () => {
      env2.fetch.mockResolvedValue(answer(404, { code: 'AUCTION_NOT_FOUND', context: {} }));
      renderWithProviders(<MatriculaRow code="9000000000011" retrievedAt={null} />);

      await userEvent.click(button());

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Não encontramos a matrícula deste imóvel. Atualize a página e tente de novo.',
      );
      expect(env2.tab.close).toHaveBeenCalledOnce();
    });

    it.each([
      ['a server error', () => answer(500, { code: 'INTERNAL', context: {} })],
      ['a body that is not an error', () => new Response('<html>oops</html>', { status: 502 })],
      ['a 200 that is not JSON', () => new Response('<html>oops</html>', { status: 200 })],
      ['a 200 with no link', () => answer(200, { expiresInSeconds: 60 })],
      ['a link that is not http(s)', () => answer(200, { url: 'javascript:alert(1)' })],
      [
        'a link over plain http',
        () => answer(200, { url: 'http://private.example.test/m.pdf?signature=x' }),
      ],
    ])(
      'says it could not open, with %s, and shows nothing from the answer',
      async (_name, make) => {
        env2.fetch.mockResolvedValue(make());
        renderWithProviders(<MatriculaRow code="9000000000011" retrievedAt={null} />);

        await userEvent.click(button());

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent('Não foi possível abrir a matrícula. Tente de novo.');
        expect(alert).not.toHaveTextContent(/oops|alert\(1\)|INTERNAL/);
        expect(env2.tab.close).toHaveBeenCalledOnce();
        expect(env2.tab.location.replace).not.toHaveBeenCalled();
      },
    );

    it('says it could not open when the network fails, and the button works again', async () => {
      env2.fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      renderWithProviders(<MatriculaRow code="9000000000011" retrievedAt={null} />);

      await userEvent.click(button());

      expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível abrir');
      expect(env2.tab.close).toHaveBeenCalledOnce();
      expect(button()).not.toHaveAttribute('aria-disabled');
    });

    it('clears the message when the person tries again', async () => {
      env2.fetch
        .mockResolvedValueOnce(answer(500, { code: 'INTERNAL', context: {} }))
        .mockResolvedValueOnce(answer(200, { url: SIGNED, expiresInSeconds: 60 }));
      renderWithProviders(<MatriculaRow code="9000000000011" retrievedAt={null} />);

      await userEvent.click(button());
      await screen.findByRole('alert');
      await userEvent.click(button());

      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });

  it('says so, and asks nothing, when the browser would not open the new tab', async () => {
    env2.open.mockReturnValue(null);
    renderWithProviders(<MatriculaRow code="9000000000011" retrievedAt={null} />);

    await userEvent.click(button());

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'O navegador bloqueou a nova aba. Permita janelas deste site e tente de novo.',
    );
    expect(env2.fetch).not.toHaveBeenCalled();
  });

  // SC-02, BR-001-18: an answer that lands after the session changed belongs to the older session
  describe('when the session changes while the link is awaited', () => {
    it('closes the tab and opens nothing, even for a 200 with a link', async () => {
      let release: (response: Response) => void = () => {};
      env2.fetch.mockReturnValue(new Promise<Response>((resolve) => (release = resolve)));
      renderWithProviders(<MatriculaRow code="9000000000011" retrievedAt={null} />);

      await userEvent.click(button());
      bumpAuthGeneration();
      await act(async () => {
        release(answer(200, { url: SIGNED, expiresInSeconds: 60 }));
      });

      expect(env2.tab.location.replace).not.toHaveBeenCalled();
      expect(env2.tab.close).toHaveBeenCalledOnce();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(button()).not.toHaveAttribute('aria-disabled');
    });

    it('closes the tab and shows no sign-in prompt for a late 401', async () => {
      let release: (response: Response) => void = () => {};
      env2.fetch.mockReturnValue(new Promise<Response>((resolve) => (release = resolve)));
      renderWithProviders(<MatriculaRow code="9000000000011" retrievedAt={null} />);

      await userEvent.click(button());
      bumpAuthGeneration();
      await act(async () => {
        release(answer(401, { code: 'UNAUTHENTICATED', context: {} }));
      });

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(env2.tab.close).toHaveBeenCalledOnce();
      expect(button()).not.toHaveAttribute('aria-disabled');
    });

    it('closes the tab quietly when the request fails after the change', async () => {
      let fail: (error: Error) => void = () => {};
      env2.fetch.mockReturnValue(new Promise<Response>((_resolve, reject) => (fail = reject)));
      renderWithProviders(<MatriculaRow code="9000000000011" retrievedAt={null} />);

      await userEvent.click(button());
      bumpAuthGeneration();
      await act(async () => {
        fail(new TypeError('Failed to fetch'));
      });

      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(env2.tab.close).toHaveBeenCalledOnce();
      expect(button()).not.toHaveAttribute('aria-disabled');
    });
  });

  // SC-02, BR-001-18: a message belongs to the account that caused it
  describe('when the account changes after a message was shown', () => {
    const refuseUnconfirmed = () =>
      env2.fetch.mockResolvedValue(
        answer(403, { code: 'EMAIL_VERIFICATION_REQUIRED', context: {} }),
      );

    it('drops the message when the person signs out', async () => {
      refuseUnconfirmed();
      const { rerender } = renderWithProviders(
        <MatriculaRow code="9000000000011" retrievedAt={null} />,
      );
      await userEvent.click(button());
      expect(await screen.findByRole('alert')).toHaveTextContent('Confirme seu e-mail');

      env.user = null;
      rerender(<MatriculaRow code="9000000000011" retrievedAt={null} />);

      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('drops the message for another account, and keeps it for the same one', async () => {
      refuseUnconfirmed();
      const { rerender } = renderWithProviders(
        <MatriculaRow code="9000000000011" retrievedAt={null} />,
      );
      await userEvent.click(button());
      await screen.findByRole('alert');

      rerender(<MatriculaRow code="9000000000011" retrievedAt="2026-11-28T13:00:00Z" />);
      expect(screen.getByRole('alert')).toBeVisible();

      env.user = { _id: 'u2' };
      rerender(<MatriculaRow code="9000000000011" retrievedAt="2026-11-28T13:00:00Z" />);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });

  it('opens the link once and warns of nothing when it is left before the answer', async () => {
    const errors = vi.spyOn(console, 'error');
    let release: (response: Response) => void = () => {};
    env2.fetch.mockReturnValue(new Promise<Response>((resolve) => (release = resolve)));
    const { unmount } = renderWithProviders(
      <MatriculaRow code="9000000000011" retrievedAt={null} />,
    );

    await userEvent.click(button());
    unmount();
    await act(async () => {
      release(answer(200, { url: SIGNED, expiresInSeconds: 60 }));
    });

    expect(env2.tab.location.replace).toHaveBeenCalledOnce();
    expect(errors).not.toHaveBeenCalled();
  });

  it('does not touch a tab the person already closed', async () => {
    env2.fetch.mockResolvedValue(answer(200, { url: SIGNED, expiresInSeconds: 60 }));
    Object.assign(env2.tab, { closed: true });
    renderWithProviders(<MatriculaRow code="9000000000011" retrievedAt={null} />);

    await userEvent.click(button());

    expect(env2.tab.location.replace).not.toHaveBeenCalled();
  });

  it.each(['light', 'dark'] as const)(
    'passes axe, as a visitor and with an error shown (%s)',
    async (scheme) => {
      env.user = null;
      const { container, rerender } = renderWithProviders(
        <MatriculaRow code="9000000000011" retrievedAt="2026-11-28T13:00:00Z" />,
        { scheme },
      );
      expect(await axe(container)).toHaveNoViolations();

      env.user = { _id: 'u1' };
      env2.fetch.mockResolvedValue(answer(429, { code: 'TOO_MANY_REQUESTS', context: {} }));
      rerender(<MatriculaRow code="9000000000011" retrievedAt="2026-11-28T13:00:00Z" />);
      await userEvent.click(button());
      await screen.findByRole('alert');
      expect(await axe(container)).toHaveNoViolations();
    },
  );
});
