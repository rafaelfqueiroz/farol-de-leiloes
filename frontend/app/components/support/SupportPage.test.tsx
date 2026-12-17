import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ResendVerificationProvider } from '@/app/contexts/ResendVerificationContext';
import { ApiError } from '@/lib/api-error';
import messages from '@/messages/pt-BR.json';
import { axe, renderWithProviders as render } from '@/test/render';
import { THROTTLE_PAUSE_MS } from './RequestForm';
import Page from './SupportPage';
import { fakeBff, pageOf, refusal, SUPPORT_ADDRESS } from './support-test-support';

// SPEC-009 BR-009-01..BR-009-08 (frames of /support, approved on #9): the public questions and
// contact, and every state of the request form.
// the root layout's provider of the wait between confirmation links
function SupportPage() {
  return (
    <ResendVerificationProvider>
      <Page />
    </ResendVerificationProvider>
  );
}

const env = vi.hoisted(() => ({ auth: {} as Record<string, unknown> }));
vi.mock('@/app/contexts/AuthContext', () => ({ useAuth: () => env.auth }));
vi.mock('@/lib/report-client-error', () => ({ reportClientError: vi.fn() }));

const resend = vi.fn();
const refreshUser = vi.fn();
const loadUser = vi.fn();

const account = {
  _id: 'u1',
  name: 'Maria Ficticia',
  email: 'maria.ficticia@example.test',
  emailVerified: true,
};

const authAs = (over: Record<string, unknown>) => ({
  user: account,
  loading: false,
  isAuthenticated: true,
  sessionLookupFailed: false,
  resendVerificationEmail: resend,
  refreshUser,
  loadUser,
  ...over,
});
const visitor = () => authAs({ user: null, isAuthenticated: false });

const CREATED = {
  id: '64b7f0000000000000000a01',
  protocol: 'FL-2026-000123',
  createdAt: '2026-11-23T12:41:00.000Z',
  status: 'open',
  confirmationSent: true,
};

const routes = () => ({
  'GET /api/support/contact': { body: { email: SUPPORT_ADDRESS } },
  'GET /api/support/mine?page=1&pageSize=20': { body: pageOf([]) },
  'POST /api/support': { status: 201, body: CREATED },
});

let bff: ReturnType<typeof fakeBff>;

beforeEach(() => {
  env.auth = authAs({});
  bff = fakeBff(routes());
  resend.mockReset();
  refreshUser.mockReset();
  loadUser.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const page = (scheme: 'light' | 'dark' = 'light') =>
  render(
    <main>
      <SupportPage />
    </main>,
    { scheme },
  );

// TS-20, #167: the form's controls are found by label and button text. A role query with a name
// computes styles for the whole page in jsdom, which a loaded CI runner under coverage cannot
// afford; 'starts empty' asserts the accessible names.
const labelled = (label: string, selector = 'input') => screen.getByLabelText(label, { selector });
const subjectField = () => labelled('Assunto');
const messageField = () => labelled('Mensagem', 'textarea');
const consent = () => labelled('Permitir que a equipe de suporte veja meus dados no produto');
const submitButton = (name = 'Enviar solicitação') =>
  screen.getByText(name, { selector: 'button' });

const MESSAGE = 'Vi duas cobranças parecidas na minha fatura deste mês.';

// one paste per field: MUI re-renders on every key, which a loaded CI runner cannot afford
async function enter(user: ReturnType<typeof userEvent.setup>, field: HTMLElement, text: string) {
  // clear() leaves the emptied field focused; an empty one only needs the click
  if ((field as HTMLInputElement).value) await user.clear(field);
  else await user.click(field);
  if (text) await user.paste(text);
}

// one change event, no focus or key handling: for the tests about what comes after the sending
const fill = (field: HTMLElement, text: string) =>
  fireEvent.change(field, { target: { value: text } });

async function fillAndSend(subject = 'Dúvida sobre a cobrança', message = MESSAGE) {
  const user = userEvent.setup();
  page();
  await enter(user, subjectField(), subject);
  await enter(user, messageField(), message);
  await user.click(submitButton());
  return user;
}

const posts = () => bff.calls.filter((call) => call.method === 'POST');

const EMPTY_LIST = 'Você ainda não abriu nenhuma solicitação';

// TS-19: axe has its own tests, so that no test pays for both an audit and a long list of
// assertions on the CI runner. Before an audit the page is waited for by text, which computes no
// styles; the test beside it asserts the same elements by role.
async function addressAndListShown() {
  await screen.findByText(SUPPORT_ADDRESS, { selector: 'a' });
  await screen.findByText(EMPTY_LIST);
}

describe('BR-009-01, BR-009-03: a visitor', () => {
  beforeEach(() => {
    env.auth = visitor();
  });

  it.each(['light', 'dark'] as const)(
    'reads the questions, the first one open, and the contact address, and passes axe (%s)',
    async (scheme) => {
      const { baseElement } = page(scheme);

      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
      expect(
        screen.getByRole('button', { name: messages.support.faq.saleTypes.question }),
      ).toHaveAttribute('aria-expanded', 'true');
      expect(
        screen.getByRole('button', { name: messages.support.faq.noBids.question }),
      ).toHaveAttribute('aria-expanded', 'false');
      expect(await screen.findByRole('link', { name: SUPPORT_ADDRESS })).toHaveAttribute(
        'href',
        `mailto:${SUPPORT_ADDRESS}`,
      );
      expect(await axe(baseElement)).toHaveNoViolations();
    },
  );

  it('BR-009-04: is asked to sign in, with no fields and no list of requests', async () => {
    page();

    const card = screen.getByRole('region', { name: 'Abrir uma solicitação' });
    expect(within(card).getByRole('link', { name: 'Entrar' })).toHaveAttribute(
      'href',
      '/login?next=/support',
    );
    expect(within(card).getByRole('link', { name: 'Criar conta' })).toHaveAttribute(
      'href',
      '/register',
    );
    expect(
      await within(card).findByText(`Sem acesso à conta? Escreva para ${SUPPORT_ADDRESS}.`),
    ).toBeVisible();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Minhas solicitações' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Minhas solicitações' })).not.toBeInTheDocument();
    expect(bff.calls.map((call) => call.path)).toEqual(['/api/support/contact']);
  });

  it('BR-009-02: states no price or limit and points to the plans page', async () => {
    const user = userEvent.setup();
    page();

    await user.click(screen.getByRole('button', { name: messages.support.faq.plans.question }));

    expect(screen.getByRole('link', { name: 'Ver planos' })).toHaveAttribute('href', '/plans');
    expect(JSON.stringify(messages.support)).not.toMatch(/R\$|Standard|Premium|Gratuito/);
  });

  it('opens and closes the questions one by one, with the address in the answers', async () => {
    const user = userEvent.setup();
    page();
    await screen.findByRole('link', { name: SUPPORT_ADDRESS });
    const privacy = screen.getByRole('button', { name: messages.support.faq.privacy.question });

    await user.click(privacy);

    expect(privacy).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('link', { name: 'Privacidade e dados' })).toHaveAttribute(
      'href',
      '/profile/privacidade',
    );
    expect(
      screen.getByRole('region', { name: messages.support.faq.privacy.question }),
    ).toHaveTextContent(SUPPORT_ADDRESS);
    for (const id of ['personas', 'contact'] as const) {
      await user.click(screen.getByRole('button', { name: messages.support.faq[id].question }));
    }
    expect(screen.getByText('Uma conta pode ter mais de um perfil.')).toBeVisible();
    expect(
      screen.getByText('A equipe responde por e-mail, fora do produto. Não há chat.'),
    ).toBeVisible();
  });

  it('BR-009-03: says when the address cannot be read and reads it again', async () => {
    bff.routes['GET /api/support/contact'] = refusal('BACKEND_UNAVAILABLE', 502);
    const user = userEvent.setup();
    page();
    expect(await screen.findByText('Não foi possível carregar o e-mail de suporte.')).toBeVisible();

    bff.routes['GET /api/support/contact'] = { body: { email: SUPPORT_ADDRESS } };
    await user.click(screen.getByRole('button', { name: 'Tentar de novo' }));

    expect(await screen.findByRole('link', { name: SUPPORT_ADDRESS })).toBeVisible();
  });
});

describe('the states of the account (frames 2, 11 and 12)', () => {
  it.each(['light', 'dark'] as const)(
    'BR-009-04: an unconfirmed account is asked to confirm, with no fields (%s)',
    async (scheme) => {
      env.auth = authAs({ user: { ...account, emailVerified: false } });
      const { baseElement } = page(scheme);

      expect(screen.getByText('Confirme seu e-mail para abrir uma solicitação')).toBeVisible();
      expect(screen.getByText(/Enviamos um link de confirmação para maria/)).toBeVisible();
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
      expect(
        screen.queryByRole('heading', { name: 'Minhas solicitações' }),
      ).not.toBeInTheDocument();
      await screen.findByRole('link', { name: SUPPORT_ADDRESS });
      expect(await axe(baseElement)).toHaveNoViolations();
    },
  );

  it('BR-001-04: sends the link again, says so and makes the button wait', async () => {
    env.auth = authAs({ user: { ...account, emailVerified: false } });
    resend.mockResolvedValue(120);
    const user = userEvent.setup();
    page();

    await user.click(screen.getByRole('button', { name: 'Reenviar e-mail de confirmação' }));

    expect(resend).toHaveBeenCalledTimes(1);
    expect(screen.getByText(`Enviamos um novo link para ${account.email}.`)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Reenviar em 2:00' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('shows why the link could not be sent again, and reads the account when it is confirmed already', async () => {
    env.auth = authAs({ user: { ...account, emailVerified: false } });
    resend.mockRejectedValueOnce(new ApiError('TOO_MANY_REQUESTS', {}, 429));
    const user = userEvent.setup();
    page();

    await user.click(screen.getByRole('button', { name: 'Reenviar e-mail de confirmação' }));
    expect(screen.getByText(messages.errors.TOO_MANY_REQUESTS)).toBeVisible();

    resend.mockRejectedValueOnce(new ApiError('EMAIL_ALREADY_VERIFIED', {}, 409));
    await user.click(screen.getByRole('button', { name: 'Reenviar e-mail de confirmação' }));
    expect(refreshUser).toHaveBeenCalled();
  });

  it('shows skeletons while the account is checked, with the questions already there', () => {
    env.auth = authAs({ user: null, loading: true, isAuthenticated: false });
    page();

    const card = screen.getByRole('region', { name: 'Abrir uma solicitação' });
    expect(card).toHaveAttribute('aria-busy', 'true');
    expect(within(card).getByRole('status')).toHaveTextContent('Verificando sua conta');
    expect(screen.getByRole('heading', { name: 'Perguntas frequentes' })).toBeVisible();
    // nobody is assumed a visitor yet
    expect(
      screen.getByRole('button', { name: messages.support.faq.saleTypes.question }),
    ).toHaveAttribute('aria-expanded', 'false');
  });

  it('says when the account cannot be checked, with a retry and the address', async () => {
    env.auth = authAs({ user: null, isAuthenticated: false, sessionLookupFailed: true });
    const user = userEvent.setup();
    page();

    expect(screen.getByText('Não conseguimos verificar sua conta')).toBeVisible();
    await screen.findByRole('link', { name: SUPPORT_ADDRESS });
    expect(
      screen.getByText(`Tente de novo. Enquanto isso, você pode escrever para ${SUPPORT_ADDRESS}.`),
    ).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Tentar de novo' }));

    expect(loadUser).toHaveBeenCalled();
  });
});

describe('BR-009-05, BR-009-08: the form', () => {
  it.each(['light', 'dark'] as const)(
    'starts empty, with live counters and the permission unticked and explained (%s)',
    async (scheme) => {
      page(scheme);

      expect(subjectField()).toHaveAccessibleName('Assunto');
      expect(messageField()).toHaveAccessibleName('Mensagem');
      expect(consent()).toHaveAccessibleName(
        'Permitir que a equipe de suporte veja meus dados no produto',
      );
      expect(submitButton()).toHaveAccessibleName('Enviar solicitação');
      expect(subjectField()).toHaveValue('');
      expect(subjectField()).toHaveAccessibleDescription(/De 3 a 200 caracteres\..*0 de 200/);
      expect(messageField()).toHaveAccessibleDescription(/De 10 a 5\.000 caracteres.*0 de 5\.000/);
      expect(consent()).not.toBeChecked();
      expect(consent()).toHaveAccessibleDescription(/A equipe só pode olhar, nunca alterar nada\./);
      expect(consent()).toHaveAccessibleDescription(/por no máximo 7 dias\./);
      expect(submitButton()).toBeEnabled();
      expect(screen.getByRole('link', { name: 'Minhas solicitações' })).toHaveAttribute(
        'href',
        '#mine',
      );
      await screen.findByRole('link', { name: SUPPORT_ADDRESS });
      await screen.findByRole('heading', { name: EMPTY_LIST });
    },
  );

  it.each(['light', 'dark'] as const)('passes axe while empty (%s)', async (scheme) => {
    const { baseElement } = page(scheme);

    await addressAndListShown();

    expect(await axe(baseElement)).toHaveNoViolations();
  });

  it('counts what is typed and sends the ticked permission (frame "Preenchido")', async () => {
    const user = userEvent.setup();
    page();

    await enter(user, subjectField(), 'Cobrança');
    await enter(user, messageField(), MESSAGE);
    await user.click(consent());

    expect(screen.getByText('8 de 200')).toBeVisible();
    expect(consent()).toBeChecked();
    await user.click(submitButton());
    expect(posts()).toEqual([
      {
        method: 'POST',
        path: '/api/support',
        body: { subject: 'Cobrança', message: MESSAGE, allowDataAccess: true },
      },
    ]);
  });

  const sendBroken = () => fillAndSend('Oi', 'a'.repeat(5001));

  it('names each broken field and sends nothing; the text stays', async () => {
    await sendBroken();

    expect(screen.getByText('Corrija os campos marcados para enviar.')).toBeVisible();
    expect(screen.getByText('O assunto precisa ter de 3 a 200 caracteres.')).toBeVisible();
    expect(
      screen.getByText('A mensagem pode ter no máximo 5.000 caracteres. Tire 1 caractere.'),
    ).toBeVisible();
    expect(screen.getByText('5.001 de 5.000')).toBeVisible();
    expect(subjectField()).toHaveAttribute('aria-invalid', 'true');
    expect(subjectField()).toHaveFocus();
    expect(subjectField()).toHaveValue('Oi');
    expect(posts()).toEqual([]);
  });

  it('the subject error goes once the subject is fixed', async () => {
    const user = await sendBroken();

    await enter(user, subjectField(), 'Cobrança');

    expect(
      screen.queryByText('O assunto precisa ter de 3 a 200 caracteres.'),
    ).not.toBeInTheDocument();
  });

  it('the message error follows what is typed, and sending again focuses it, sending nothing', async () => {
    const user = await fillAndSend('Cobrança', 'a'.repeat(5001));

    await enter(user, messageField(), 'curta');
    expect(screen.getByText('A mensagem precisa ter de 10 a 5.000 caracteres.')).toBeVisible();
    await user.click(submitButton());
    expect(messageField()).toHaveFocus();
    expect(posts()).toEqual([]);
  });

  it('locks the fields while it sends, and does not send twice', async () => {
    let finish!: () => void;
    bff.routes['POST /api/support'] = () =>
      new Promise((resolve) => {
        finish = () => resolve({ status: 201, body: CREATED });
      });
    const user = await fillAndSend();

    const busy = screen.getByRole('button', { name: 'Enviando…' });
    expect(busy).toHaveAttribute('aria-busy', 'true');
    expect(subjectField()).toBeDisabled();
    expect(messageField()).toBeDisabled();
    expect(consent()).toBeDisabled();
    await user.click(busy);
    expect(posts()).toHaveLength(1);
    await act(async () => finish());
  });

  it.each([
    [
      'the server is down',
      refusal('BACKEND_UNAVAILABLE', 502),
      messages.support.form.sendFailed.text,
    ],
    ['a server fault', refusal('INTERNAL_ERROR', 500), messages.support.form.sendFailed.text],
    ['another refusal', refusal('VALIDATION_FAILED', 400), messages.errors.VALIDATION_FAILED],
  ])('keeps the text when %s, and offers to send again', async (_label, answer, text) => {
    bff.routes['POST /api/support'] = answer;
    await fillAndSend();

    expect(screen.getByText('Não foi possível enviar agora')).toBeVisible();
    expect(screen.getByText(text)).toBeVisible();
    expect(subjectField()).toHaveValue('Dúvida sobre a cobrança');
    expect(messageField()).toHaveValue(MESSAGE);
    expect(submitButton('Tentar enviar de novo')).toBeEnabled();
  });

  it('reads the account again when the API says the address is unconfirmed', async () => {
    bff.routes['POST /api/support'] = refusal('EMAIL_VERIFICATION_REQUIRED', 403);
    await fillAndSend();

    expect(refreshUser).toHaveBeenCalled();
    expect(screen.getByText(messages.errors.EMAIL_VERIFICATION_REQUIRED)).toBeVisible();
  });

  it('SC-04: when throttled, keeps the text and waits, with no countdown', async () => {
    bff.routes['POST /api/support'] = refusal('TOO_MANY_REQUESTS', 429);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await fillAndSend();

    expect(screen.getByText('Muitas solicitações em pouco tempo')).toBeVisible();
    expect(
      screen.getByText('Aguarde alguns minutos e tente novamente. Seus textos foram mantidos.'),
    ).toBeVisible();
    expect(submitButton('Aguarde para enviar de novo')).toBeDisabled();
    expect(subjectField()).toHaveValue('Dúvida sobre a cobrança');

    await act(() => vi.advanceTimersByTimeAsync(THROTTLE_PAUSE_MS));

    expect(submitButton()).toBeEnabled();
  });
});

describe('BR-009-06, BR-009-07: a stored request', () => {
  // The arrange of the three tests below, inside each one's own time. Events are fired directly:
  // pasting and clicking as a person does is 'counts what is typed and sends the ticked permission'.
  function sendRequest(scheme: 'light' | 'dark') {
    const view = page(scheme);
    fill(subjectField(), '  Dúvida   sobre a cobrança ');
    fill(messageField(), MESSAGE);
    fireEvent.click(consent());
    fireEvent.click(submitButton());
    return view;
  }

  const listReadAgain = () =>
    waitFor(() =>
      expect(bff.calls.filter((call) => call.path.startsWith('/api/support/mine'))).toHaveLength(2),
    );

  it.each(['light', 'dark'] as const)(
    'shows the protocol, that the confirmation went, and the copy in place of the form (%s)',
    async (scheme) => {
      sendRequest(scheme);

      // by text, not by role: a role query with a name computes styles for the whole page (#167)
      const heading = await screen.findByText('Solicitação enviada', { selector: 'h2' });
      // #246: RequestSent focuses its title in an effect, which a loaded runner gets to only after
      // the title is on screen, so the focus is waited for and not read once
      await waitFor(() => expect(heading).toHaveFocus());
      const card = heading.closest('section') as HTMLElement;
      expect(card).toHaveAccessibleName('Solicitação enviada');
      expect(within(card).getByText('FL-2026-000123')).toBeVisible();
      expect(
        within(card).getByText(
          `Enviamos uma confirmação para ${account.email}. Ela costuma chegar em poucos minutos; veja também a caixa de spam.`,
        ),
      ).toBeVisible();
      expect(within(card).getByText('Dúvida sobre a cobrança')).toBeVisible();
      expect(within(card).getByText(MESSAGE)).toBeVisible();
      expect(within(card).getByText(messages.support.sent.allowed)).toBeVisible();
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    },
  );

  it.each(['light', 'dark'] as const)(
    'reads the list of requests again once it is stored (%s)',
    async (scheme) => {
      sendRequest(scheme);

      await listReadAgain();
      await screen.findByRole('heading', { name: EMPTY_LIST });
      await screen.findByRole('link', { name: SUPPORT_ADDRESS });
    },
  );

  it.each(['light', 'dark'] as const)('passes axe once it is stored (%s)', async (scheme) => {
    const { baseElement } = sendRequest(scheme);

    await screen.findByText(messages.support.sent.heading, { selector: 'h2' });
    await listReadAgain();
    await addressAndListShown();

    expect(await axe(baseElement)).toHaveNoViolations();
  });

  it('BR-009-07: when the confirmation is not out yet, says it will be retried, not that it was sent', async () => {
    bff.routes['POST /api/support'] = {
      status: 201,
      body: { ...CREATED, confirmationSent: false },
    };
    await fillAndSend();

    const card = screen.getByRole('region', { name: 'Solicitação registrada' });
    expect(within(card).getByText(messages.support.sent.pendingTitle)).toBeVisible();
    expect(within(card).getByText(messages.support.sent.pendingText)).toBeVisible();
    expect(within(card).getByText('FL-2026-000123')).toBeVisible();
    expect(within(card).getByText(messages.support.sent.notAllowed)).toBeVisible();
    expect(screen.queryByText(/Enviamos uma confirmação/)).not.toBeInTheDocument();
  });

  it('BR-009-11: shows the words as text, never as markup', async () => {
    const typed = '<b>teste</b><script>alert(1)</script>';
    const { baseElement } = await (async () => {
      const user = userEvent.setup();
      const view = page();
      await enter(user, subjectField(), '<i>assunto</i>');
      await enter(user, messageField(), typed);
      await user.click(submitButton());
      return view;
    })();

    expect(screen.getByText(typed)).toBeVisible();
    expect(screen.getByText('<i>assunto</i>')).toBeVisible();
    expect(baseElement.querySelector('b, i, script')).toBeNull();
  });

  it('copies the protocol and says so, or says that it could not', async () => {
    const user = await fillAndSend();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValueOnce();

    const copy = () => screen.getByText('Copiar protocolo', { selector: 'button' });

    await user.click(copy());
    expect(writeText).toHaveBeenCalledWith('FL-2026-000123');
    expect(screen.getByText('Protocolo copiado.')).toBeVisible();

    writeText.mockRejectedValueOnce(new Error('denied'));
    await user.click(copy());
    expect(screen.getByText(messages.support.sent.copyFailed)).toBeVisible();
  });

  it('opens a new, empty request', async () => {
    const user = await fillAndSend();
    expect(screen.getByRole('link', { name: 'Ver minhas solicitações' })).toHaveAttribute(
      'href',
      '#mine',
    );

    await user.click(screen.getByText('Abrir outra solicitação', { selector: 'button' }));

    expect(subjectField()).toHaveValue('');
    expect(messageField()).toHaveValue('');
    expect(consent()).not.toBeChecked();
  });
});

describe('the form belongs to one account (SC-33 finding 1, BR-009-08)', () => {
  const other = { ...account, _id: 'u2', email: 'outra.conta@example.test' };
  const view = () => (
    <main>
      <SupportPage />
    </main>
  );

  it('keeps neither the text nor the ticked permission of the account before', async () => {
    const user = userEvent.setup();
    const { rerender } = render(view());
    await enter(user, subjectField(), 'Texto da conta A');
    await enter(user, messageField(), MESSAGE);
    await user.click(consent());

    env.auth = authAs({ user: other });
    rerender(view());

    expect(subjectField()).toHaveValue('');
    expect(messageField()).toHaveValue('');
    expect(consent()).not.toBeChecked();
  });

  it('does not show the confirmation of the account before', async () => {
    const user = userEvent.setup();
    const { rerender } = render(view());
    await enter(user, subjectField(), 'Texto da conta A');
    await enter(user, messageField(), MESSAGE);
    await user.click(submitButton());
    await screen.findByRole('region', { name: 'Solicitação enviada' });

    env.auth = authAs({ user: other });
    rerender(view());

    expect(screen.queryByRole('region', { name: 'Solicitação enviada' })).not.toBeInTheDocument();
    expect(screen.queryByText('Texto da conta A')).not.toBeInTheDocument();
  });
});
