import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { axe, renderWithProviders as render } from '@/test/render';
import UnsubscribePage from './UnsubscribePage';

// SPEC-008 BR-008-37 (frames F5a-F5d with the texts of 24/12 on issue #8, choice 13 A): the page of
// an unsubscribe link. Nothing changes until its button is pressed.
const env = vi.hoisted(() => ({ reportClientError: vi.fn() }));
vi.mock('@/lib/report-client-error', () => ({ reportClientError: env.reportClientError }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const TOKEN = 'Ab1_-'.repeat(12).slice(0, 56);
const fetchMock = vi.fn();

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const failure = (status: number, code: string) => json({ code, context: {} }, status);

/** The answers of the three routes, by action. */
function serve(answers: Partial<Record<'status' | 'confirm' | 'undo', () => Response>>) {
  fetchMock.mockImplementation(async (url: string) => {
    const action = url.slice('/api/unsubscribe/'.length) as 'status';
    const answer = answers[action];
    if (!answer) throw new Error(`unexpected call ${url}`);
    return answer();
  });
}
const calls = () => fetchMock.mock.calls.map(([url]) => url as string);
const status =
  (kind: 'digest' | 'reminder', off = false, undoable = false) =>
  () =>
    json({ kind, off, undoable });

const h1 = () => screen.getByRole('heading', { level: 1 });
const button = (name: string) => screen.getByRole('button', { name });
const preferencesLink = () =>
  screen.getByRole('link', { name: 'Entrar para ajustar todas as preferências' });
const open = async (title: string) => {
  const view = render(<UnsubscribePage />);
  expect(await screen.findByRole('heading', { level: 1, name: title })).toBeVisible();
  return view;
};

beforeEach(() => {
  window.location.hash = TOKEN;
  vi.stubGlobal('fetch', fetchMock);
  env.reportClientError.mockReset();
});
afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  window.location.hash = '';
});

const ASK_DIGEST = 'Parar de receber o resumo diário?';
const ASK_REMINDER = 'Parar de receber lembretes por e-mail?';

describe('before the click (choice 13 A)', () => {
  it('F5a: says what a digest link stops, and only reads the state', async () => {
    serve({ status: status('digest') });
    const { container } = await open(ASK_DIGEST);

    expect(screen.getByText('Você deixa de receber por e-mail:')).toBeVisible();
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(
      expect.arrayContaining([
        'Novos imóveis nos seus filtros salvos',
        'Mudanças nos imóveis que você acompanha',
      ]),
    );
    expect(screen.getByText('Os lembretes e os avisos da conta não mudam.')).toBeVisible();
    expect(button('Parar de receber o resumo')).toBeVisible();
    expect(preferencesLink()).toHaveAttribute('href', '/profile/notifications');
    expect(screen.getByRole('contentinfo')).toBeInTheDocument();
    expect(calls()).toEqual(['/api/unsubscribe/status']);
    expect(JSON.parse(fetchMock.mock.calls[0]?.[1].body as string)).toEqual({ token: TOKEN });
    expect(await axe(container)).toHaveNoViolations();
  });

  it('F5b: says what becomes of scheduled reminders, with no count', async () => {
    serve({ status: status('reminder') });
    await open(ASK_REMINDER);

    expect(screen.getByText('Você deixa de receber os lembretes de data de leilão.')).toBeVisible();
    expect(screen.getByRole('note')).toHaveTextContent(
      'Os lembretes já agendados não são cancelados agora: cada um é cancelado na hora do envio, se os lembretes continuarem desligados.',
    );
    expect(screen.getByText('Os outros avisos não mudam.')).toBeVisible();
    expect(button('Parar de receber lembretes')).toBeVisible();
    expect(screen.getByRole('main').textContent).not.toMatch(/\d lembrete/);
  });

  // the boards' own looks, which the shared defaults do not give
  it('F5a: draws the two things that stop in bold', async () => {
    serve({ status: status('digest') });
    await open(ASK_DIGEST);

    for (const item of screen.getAllByRole('listitem').slice(0, 2)) {
      expect(getComputedStyle(item).fontWeight).toBe('600');
    }
  });

  it('shows only the spinner while it reads', () => {
    fetchMock.mockReturnValue(new Promise(() => undefined));
    render(<UnsubscribePage />);

    expect(h1()).toHaveTextContent('Carregando…');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('the click', () => {
  it('holds the button with "Desligando…" until the answer, then moves focus to the new title', async () => {
    let answer: (response: Response) => void = () => undefined;
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith('status')
        ? json({ kind: 'digest', off: false, undoable: false })
        : new Promise<Response>((resolve) => (answer = resolve)),
    );
    const user = userEvent.setup();
    await open(ASK_DIGEST);

    await user.click(button('Parar de receber o resumo'));
    const busy = button('Desligando…');
    expect(busy).toHaveAttribute('aria-busy', 'true');
    await user.click(busy);
    await act(async () => answer(json({ kind: 'digest', undoable: true })));

    expect(calls()).toEqual(['/api/unsubscribe/status', '/api/unsubscribe/confirm']);
    expect(h1()).toHaveTextContent('Resumo diário desligado');
    expect(h1()).toHaveFocus();
    expect(screen.getByText('Você não vai mais receber o resumo diário por e-mail.')).toBeVisible();
    expect(button('Voltar a receber o resumo')).toBeVisible();
    expect(preferencesLink()).toBeVisible();
  });

  it('F5c: reminders off, with what becomes of the scheduled ones', async () => {
    serve({
      status: status('reminder'),
      confirm: () => json({ kind: 'reminder', undoable: true }),
    });
    const user = userEvent.setup();
    const { container } = await open(ASK_REMINDER);

    await user.click(button('Parar de receber lembretes'));

    expect(h1()).toHaveTextContent('Lembretes por e-mail desligados');
    expect(
      screen.getByText(
        'Os lembretes já agendados continuam na sua conta. Cada um será cancelado na hora do envio, se você não ligar os lembretes antes.',
      ),
    ).toBeVisible();
    expect(button('Voltar a receber lembretes')).toBeVisible();
    expect(await axe(container)).toHaveNoViolations();
  });

  it.each([
    ['digest', 'Resumo diário ligado de novo', 'Seus avisos voltaram como estavam antes.'],
    [
      'reminder',
      'Lembretes por e-mail ligados de novo',
      'Os lembretes já agendados serão enviados no horário previsto.',
    ],
  ] as const)('undo of the %s', async (kind, title, text) => {
    serve({
      status: status(kind),
      confirm: () => json({ kind, undoable: true }),
      undo: () => json({ kind, off: false }),
    });
    const user = userEvent.setup();
    render(<UnsubscribePage />);
    await user.click(await screen.findByRole('button', { name: /^Parar de receber/ }));

    await user.click(screen.getByRole('button', { name: /^Voltar a receber/ }));

    expect(h1()).toHaveTextContent(title);
    expect(h1()).toHaveFocus();
    expect(screen.getByText(text)).toBeVisible();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(preferencesLink()).toBeVisible();
  });

  it('holds undo with "Ligando…" while it goes', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith('status')) return json({ kind: 'digest', off: false, undoable: false });
      if (url.endsWith('confirm')) return json({ kind: 'digest', undoable: true });
      return new Promise<Response>(() => undefined);
    });
    const user = userEvent.setup();
    await open(ASK_DIGEST);
    await user.click(button('Parar de receber o resumo'));

    await user.click(button('Voltar a receber o resumo'));

    expect(button('Ligando…')).toHaveAttribute('aria-busy', 'true');
  });

  it.each([
    ['confirm', () => json({ kind: 'digest', undoable: false }), 'Parar de receber o resumo'],
  ] as const)('offers no undo when %s had nothing to give back', async (_name, confirm, label) => {
    serve({ status: status('digest'), confirm });
    const user = userEvent.setup();
    await open(ASK_DIGEST);

    await user.click(button(label));

    expect(h1()).toHaveTextContent('O resumo diário já está desligado');
    expect(screen.queryByRole('button', { name: /Voltar/ })).not.toBeInTheDocument();
  });

  it('says it is still off when undo could give nothing back', async () => {
    serve({
      status: status('reminder'),
      confirm: () => json({ kind: 'reminder', undoable: true }),
      undo: () => json({ kind: 'reminder', off: true }),
    });
    const user = userEvent.setup();
    await open(ASK_REMINDER);
    await user.click(button('Parar de receber lembretes'));

    await user.click(button('Voltar a receber lembretes'));

    expect(h1()).toHaveTextContent('Os lembretes por e-mail já estão desligados');
  });
});

describe('a click that fails', () => {
  it.each([
    [() => failure(500, 'INTERNAL_ERROR'), 'Não foi possível salvar. Tente de novo.', 1],
    [
      () => failure(429, 'TOO_MANY_REQUESTS'),
      'Muitas solicitações em pouco tempo. Aguarde alguns minutos e tente novamente.',
      0,
    ],
  ])('keeps the button to try again and says why', async (confirm, text, reports) => {
    serve({ status: status('digest'), confirm });
    const user = userEvent.setup();
    await open(ASK_DIGEST);

    await user.click(button('Parar de receber o resumo'));

    expect(screen.getByRole('alert')).toHaveTextContent(text);
    expect(h1()).toHaveTextContent(ASK_DIGEST);
    expect(button('Parar de receber o resumo')).not.toHaveAttribute('aria-busy');
    expect(env.reportClientError).toHaveBeenCalledTimes(reports);
    expect(JSON.stringify(env.reportClientError.mock.calls)).not.toContain(TOKEN);
  });

  it('keeps the undo button when undo fails', async () => {
    serve({
      status: status('digest'),
      confirm: () => json({ kind: 'digest', undoable: true }),
      undo: () => failure(502, 'BACKEND_UNAVAILABLE'),
    });
    const user = userEvent.setup();
    await open(ASK_DIGEST);
    await user.click(button('Parar de receber o resumo'));

    await user.click(button('Voltar a receber o resumo'));

    expect(screen.getByRole('alert')).toHaveTextContent('Não foi possível salvar. Tente de novo.');
    expect(button('Voltar a receber o resumo')).toBeVisible();
  });

  it('says the link is not good when the click finds it so', async () => {
    serve({ status: status('digest'), confirm: () => failure(404, 'UNSUBSCRIBE_LINK_INVALID') });
    const user = userEvent.setup();
    await open(ASK_DIGEST);

    await user.click(button('Parar de receber o resumo'));

    expect(h1()).toHaveTextContent('Link inválido ou expirado');
  });
});

// BR-008-37 (owner decision of 2026-12-25): for 24 hours after its own off, the page's click or the
// mail program's, a reopened link still offers the undo.
describe('reopening a link that can still undo', () => {
  it.each([
    ['digest', 'Resumo diário desligado', 'Voltar a receber o resumo'],
    ['reminder', 'Lembretes por e-mail desligados', 'Voltar a receber lembretes'],
  ] as const)(
    'the %s: the off state with its undo, and nothing changed',
    async (kind, title, undo) => {
      serve({ status: status(kind, true, true), undo: () => json({ kind, off: false }) });
      const user = userEvent.setup();
      const { container } = await open(title);

      expect(calls()).toEqual(['/api/unsubscribe/status']);
      expect(h1()).not.toHaveFocus();
      expect(preferencesLink()).toBeVisible();
      expect(await axe(container)).toHaveNoViolations();

      await user.click(button(undo));

      expect(calls()).toEqual(['/api/unsubscribe/status', '/api/unsubscribe/undo']);
      expect(h1()).toHaveTextContent(/ligados? de novo/);
    },
  );
});

describe('opening it', () => {
  it.each([
    [
      'digest',
      'O resumo diário já está desligado',
      'Não é preciso fazer mais nada. Para voltar a receber, entre na sua conta.',
    ],
    [
      'reminder',
      'Os lembretes por e-mail já estão desligados',
      'Os lembretes já agendados serão cancelados na hora do envio, se você não ligar os lembretes antes. Para ligar de novo, entre na sua conta.',
    ],
  ] as const)('the %s already off', async (kind, title, text) => {
    serve({ status: status(kind, true) });
    await open(title);

    expect(screen.getByText(text)).toBeVisible();
    expect(preferencesLink()).toHaveAttribute('href', '/profile/notifications');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it.each([
    ['a link the API refuses', TOKEN, () => failure(404, 'UNSUBSCRIBE_LINK_INVALID')],
    ['a request the API cannot read', TOKEN, () => failure(400, 'VALIDATION_FAILED')],
  ])('says %s is not good, with one way on', async (_name, token, answer) => {
    window.location.hash = token;
    serve({ status: answer });
    const { container } = await open('Link inválido ou expirado');

    expect(
      screen.getByText(
        'Nada foi alterado. Entre na sua conta para escolher quais avisos você recebe.',
      ),
    ).toBeVisible();
    expect(screen.getByRole('link', { name: 'Entrar' })).toHaveAttribute(
      'href',
      '/profile/notifications',
    );
    expect(await axe(container)).toHaveNoViolations();
  });

  it.each(['', 'x'.repeat(513)])(
    'asks nothing for an address with no usable token',
    async (hash) => {
      window.location.hash = hash;
      await open('Link inválido ou expirado');

      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('offers to try again when the state cannot be read, with the support code', async () => {
    let attempts = 0;
    serve({
      status: () =>
        (attempts += 1) === 1 ? failure(502, 'BACKEND_UNAVAILABLE') : status('digest')(),
    });
    const user = userEvent.setup();
    await open('Não foi possível abrir esta página');
    expect(screen.getByText('Nada foi alterado. Tente novamente.')).toBeVisible();
    expect(screen.getByText('Código BACKEND_UNAVAILABLE')).toBeVisible();

    // on opening, the focus is left where the browser put it
    expect(h1()).not.toHaveFocus();

    await user.click(button('Tentar novamente'));

    expect(await screen.findByRole('heading', { level: 1, name: ASK_DIGEST })).toBeVisible();
    expect(h1()).toHaveFocus();
  });

  it('moves focus to the title again when trying again fails too', async () => {
    serve({ status: () => failure(502, 'BACKEND_UNAVAILABLE') });
    const user = userEvent.setup();
    await open('Não foi possível abrir esta página');

    await user.click(button('Tentar novamente'));

    await waitFor(() => expect(h1()).toHaveFocus());
    expect(h1()).toHaveTextContent('Não foi possível abrir esta página');
  });

  it('shows no code when the network itself failed', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    await open('Não foi possível abrir esta página');

    expect(screen.queryByText(/^Código/)).not.toBeInTheDocument();
    expect(env.reportClientError).toHaveBeenCalledWith(expect.any(TypeError), {
      where: 'UnsubscribePage.status',
    });
  });

  it('follows another link opened in the same tab', async () => {
    serve({ status: status('digest') });
    await open(ASK_DIGEST);
    serve({ status: status('reminder') });

    await act(async () => {
      window.location.hash = 'another-link-token';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });

    await waitFor(() => expect(h1()).toHaveTextContent(ASK_REMINDER));
  });
});
