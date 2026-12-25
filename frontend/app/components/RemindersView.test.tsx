import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Reminder } from '@/app/contexts/RemindersContext';
import { ApiError } from '@/lib/api-error';
import { axe, renderWithProviders as render } from '@/test/render';
import { fetchWithReminderEmails } from './notifications/notifications-test-support';
import { reminderRecord } from '@/test/reminder-record';
import RemindersView from './RemindersView';

// SPEC-007 BR-007-17 to BR-007-22 (owner decision P1-B, frames s7, s8, s10 to s13): the page of
// the reminders of an account, in "Agendados" and "Histórico".
const env = vi.hoisted(() => ({
  reminders: {
    reminders: [] as unknown[],
    loading: false,
    loadFailed: false,
    accountKey: 'a' as string | null,
    createReminder: vi.fn(),
    updateReminder: vi.fn(),
    deleteReminder: vi.fn(),
    refreshReminders: vi.fn(),
  },
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock('@/app/contexts/RemindersContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/contexts/RemindersContext')>()),
  useReminders: () => env.reminders,
}));

const NOW = new Date('2026-12-02T13:00:00.000Z');

const property = (code: string, title: string, city = 'Natal') => ({
  _id: `id-${code}`,
  code,
  title,
  city,
  state: 'RN',
  detailsUrl: null,
});
const at = (overrides: Partial<Reminder>, code: string, title: string, city?: string): Reminder =>
  reminderRecord({
    _id: `r-${code}-${overrides.leadMinutes ?? 'x'}`,
    auctionCode: code,
    auction: property(code, title, city),
    ...overrides,
  });

// the frame's three scheduled reminders, given out of order, plus one on its way
const CANDELARIA = at(
  {
    _id: 'r1',
    roundLabel: '1º Leilão',
    dateAt: '2026-12-03T13:00:00.000Z',
    leadMinutes: 60,
    sendAt: '2026-12-03T12:00:00.000Z',
  },
  '111',
  'Apartamento em Candelária',
);
const PONTA = at(
  {
    _id: 'r2',
    roundLabel: '1º Leilão',
    dateAt: '2026-12-09T13:00:00.000Z',
    leadMinutes: 1440,
    sendAt: '2026-12-08T13:00:00.000Z',
  },
  '222',
  'Casa em Ponta Negra',
);
const PARNAMIRIM = at(
  {
    _id: 'r3',
    roundLabel: '2º Leilão',
    dateAt: '2027-03-16T13:00:00.000Z',
    leadMinutes: 1440,
    sendAt: '2027-03-15T13:00:00.000Z',
  },
  '333',
  'Casa em Nova Parnamirim',
  'Parnamirim',
);
const SENDING = at(
  {
    _id: 'r4',
    state: 'SENDING',
    roundLabel: '1º Leilão',
    dateAt: '2026-12-02T14:00:00.000Z',
    leadMinutes: 60,
    sendAt: '2026-12-02T13:00:00.000Z',
  },
  '444',
  'Casa em Pitimbu',
);
const CANCELLED_UNAVAILABLE = at(
  {
    _id: 'h1',
    state: 'CANCELLED',
    cancelReason: 'PROPERTY_UNAVAILABLE',
    roundLabel: '2º Leilão',
    dateAt: '2026-12-01T13:00:00.000Z',
    sendAt: '2026-11-30T13:00:00.000Z',
  },
  '555',
  'Apartamento em Lagoa Nova',
);
const FAILED = at(
  {
    _id: 'h2',
    state: 'FAILED',
    roundLabel: '1º Leilão',
    dateAt: '2026-11-26T14:00:00.000Z',
    sendAt: '2026-11-25T14:00:00.000Z',
  },
  '666',
  'Terreno em Cidade Verde',
  'Parnamirim',
);
const SENT = at(
  {
    _id: 'h3',
    state: 'SENT',
    roundLabel: '1º Leilão',
    dateAt: '2026-11-17T13:00:00.000Z',
    sendAt: '2026-11-16T13:00:00.000Z',
    sentAt: '2026-11-16T13:00:07.000Z',
  },
  '777',
  'Casa em Pitimbu',
);
const CANCELLED_REMOVED = at(
  {
    _id: 'h4',
    state: 'CANCELLED',
    cancelReason: 'DATE_REMOVED',
    leadMinutes: 4320,
    roundLabel: '1º Leilão',
    dateAt: '2026-11-12T13:00:00.000Z',
    sendAt: '2026-11-09T13:00:00.000Z',
  },
  '888',
  'Casa em Emaús',
  'Parnamirim',
);
const ALL = [
  SENT,
  PARNAMIRIM,
  CANCELLED_REMOVED,
  PONTA,
  FAILED,
  SENDING,
  CANDELARIA,
  CANCELLED_UNAVAILABLE,
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  env.reminders = {
    reminders: ALL,
    loading: false,
    loadFailed: false,
    accountKey: 'a',
    createReminder: vi.fn(),
    // 3 days before 09/12/2026 10:00 in Brasília
    updateReminder: vi.fn(async () => ({
      ...PONTA,
      leadMinutes: 4320,
      sendAt: '2026-12-06T13:00:00.000Z',
    })),
    deleteReminder: vi.fn(async () => true),
    refreshReminders: vi.fn(async () => {}),
  };
});
afterEach(() => vi.useRealTimers());

// SPEC-008 (frame F5e): the reminder e-mails as the account has them; on unless a test says off
const preferences = vi.hoisted(() => ({ enabled: true, fetch: vi.fn() }));
beforeEach(() => {
  preferences.enabled = true;
  preferences.fetch
    .mockReset()
    .mockImplementation((url: string, init?: RequestInit) =>
      fetchWithReminderEmails(preferences.enabled)(url, init),
    );
  vi.stubGlobal('fetch', preferences.fetch);
});
afterEach(() => vi.unstubAllGlobals());

const rows = () => within(screen.getByRole('tabpanel')).getAllByRole('listitem');
const rowTitles = () =>
  rows().map((row) => within(row).getByRole('heading', { level: 2 }).textContent);

describe('RemindersView, the tabs', () => {
  it.each(['light', 'dark'] as const)(
    'has one h1, the page summary and the two tabs with their counts, and passes axe (%s)',
    async (scheme) => {
      const { container } = render(<RemindersView />, { scheme });

      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
      expect(screen.getByRole('heading', { level: 1, name: 'Lembretes' })).toBeVisible();
      // SPEC-008 BR-008-02: "preferências de notificação" is the link to the page that sets them
      const preferences = screen.getByRole('link', { name: 'preferências de notificação' });
      expect(preferences).toHaveAttribute('href', '/profile/notifications');
      expect(preferences.parentElement).toHaveTextContent(
        'Todos os horários são de Brasília. Você recebe os lembretes por e-mail, conforme suas preferências de notificação.',
      );
      const tabs = screen.getByRole('tablist', { name: 'Lembretes' });
      expect(within(tabs).getByRole('tab', { name: 'Agendados 4' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      expect(within(tabs).getByRole('tab', { name: 'Histórico 4' })).toHaveAttribute(
        'aria-selected',
        'false',
      );
      expect(await axe(container)).toHaveNoViolations();
    },
  );

  it('"Agendados" holds the reminders to be sent or being sent, the nearest send time first', () => {
    render(<RemindersView />);

    expect(rowTitles()).toEqual([
      'Casa em Pitimbu', // sending: 02/12 10:00
      'Apartamento em Candelária',
      'Casa em Ponta Negra',
      'Casa em Nova Parnamirim',
    ]);
  });

  it('"Histórico" holds what was sent, failed or was cancelled, the most recent first', async () => {
    const user = userEvent.setup();
    render(<RemindersView />);

    await user.click(screen.getByRole('tab', { name: 'Histórico 4' }));

    expect(screen.getByRole('tab', { name: 'Histórico 4' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(rowTitles()).toEqual([
      'Apartamento em Lagoa Nova', // 30/11
      'Terreno em Cidade Verde', // 25/11
      'Casa em Pitimbu', // 16/11
      'Casa em Emaús', // 09/11
    ]);
  });
});

describe('RemindersView, a scheduled row (frame s7)', () => {
  it('names the property as a link to its page, the date, the lead time and the send time in Brasília', () => {
    render(<RemindersView />);

    const row = rows()[2] as HTMLElement;
    expect(within(row).getByRole('link', { name: 'Casa em Ponta Negra' })).toHaveAttribute(
      'href',
      '/auction/222',
    );
    expect(within(row).getByText('Natal, RN')).toBeVisible();
    expect(within(row).getByText('Agendado')).toBeVisible();
    const terms = within(row)
      .getAllByRole('term')
      .map((term) => term.textContent);
    expect(terms).toEqual(['Data', 'Antecedência', 'Envio em']);
    const details = within(row)
      .getAllByRole('definition')
      .map((detail) => detail.textContent);
    expect(details).toEqual([
      '1º Leilão — 09/12/2026 10:00 (horário de Brasília)',
      '1 dia',
      '08/12/2026 10:00 (horário de Brasília)',
    ]);
  });

  it.each([
    [60, '1 hora'],
    [90, '90 minutos'],
    [4320, '3 dias'],
    [0, 'Na hora da data'],
  ])('reads a lead time of %i minutes as "%s"', (leadMinutes, text) => {
    env.reminders.reminders = [{ ...PONTA, leadMinutes }];
    render(<RemindersView />);

    expect(within(rows()[0] as HTMLElement).getByText(text)).toBeVisible();
  });

  it('shows a reminder being sent as "Enviando", with no way to change or delete it', () => {
    render(<RemindersView />);

    const row = rows()[0] as HTMLElement;
    expect(within(row).getByText('Enviando')).toBeVisible();
    expect(within(row).queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows the note a reminder already has', () => {
    env.reminders.reminders = [{ ...PONTA, description: 'Levar a procuração' }];
    render(<RemindersView />);

    expect(screen.getByText('Nota: Levar a procuração')).toBeVisible();
  });

  it('a reminder that predates dates (no round, no lead time) has only its send time, and can be deleted but not changed', () => {
    env.reminders.reminders = [{ ...PONTA, roundLabel: null, dateAt: null, leadMinutes: null }];
    render(<RemindersView />);

    const row = rows()[0] as HTMLElement;
    expect(
      within(row)
        .getAllByRole('term')
        .map((term) => term.textContent),
    ).toEqual(['Envio em']);
    expect(
      within(row).queryByRole('button', { name: /Editar antecedência/ }),
    ).not.toBeInTheDocument();
    expect(within(row).getByRole('button', { name: /Excluir lembrete/ })).toBeVisible();
  });

  it('a property gone from the base is named by its number and is no link', () => {
    env.reminders.reminders = [
      {
        ...PONTA,
        auction: { _id: '', code: '', title: null, city: null, state: null, detailsUrl: null },
        auctionCode: '8555512345678',
      },
    ];
    render(<RemindersView />);

    const row = rows()[0] as HTMLElement;
    expect(within(row).getByRole('heading', { level: 2 })).toHaveTextContent(
      'Imóvel 8555512345678',
    );
    expect(within(row).queryByRole('link')).not.toBeInTheDocument();
  });
});

describe('RemindersView, a row of the history (frame s8, DS-10, BR-007-20)', () => {
  beforeEach(async () => {
    const user = userEvent.setup();
    render(<RemindersView />);
    await user.click(screen.getByRole('tab', { name: 'Histórico 4' }));
  });

  it('says the state in words, and why when the system cancelled it', () => {
    const [unavailable, failed, sent, removed] = rows() as [
      HTMLElement,
      HTMLElement,
      HTMLElement,
      HTMLElement,
    ];

    expect(within(unavailable).getByText('Cancelado')).toBeVisible();
    expect(within(unavailable).getByText('Imóvel não está mais disponível')).toBeVisible();
    expect(within(failed).getByText('Falhou')).toBeVisible();
    expect(within(failed).getByText('Não conseguimos enviar o e-mail.')).toBeVisible();
    expect(within(sent).getByText('Enviado')).toBeVisible();
    expect(within(removed).getByText('A data foi retirada pela Caixa')).toBeVisible();
  });

  it('says "Enviado em" with the time it was sent, and "Envio previsto para" for what never went', () => {
    const [unavailable, failed, sent] = rows() as [HTMLElement, HTMLElement, HTMLElement];

    expect(within(sent).getByText('Enviado em')).toBeVisible();
    expect(within(sent).getByText('16/11/2026 10:00', { selector: 'time' })).toBeVisible();
    expect(within(failed).getByText('Envio previsto para')).toBeVisible();
    expect(within(unavailable).getByText('Envio previsto para')).toBeVisible();
  });

  it('is read only: no change and no delete', () => {
    expect(
      screen.queryByRole('button', { name: /Editar antecedência|Excluir/ }),
    ).not.toBeInTheDocument();
  });
});

describe('RemindersView, a cancelled reminder with no reason', () => {
  it('is only "Cancelado"', async () => {
    env.reminders.reminders = [{ ...CANCELLED_UNAVAILABLE, cancelReason: null }];
    const user = userEvent.setup();
    render(<RemindersView />);

    await user.click(screen.getByRole('tab', { name: /Histórico/ }));

    expect(within(rows()[0] as HTMLElement).getByText('Cancelado')).toBeVisible();
    expect(screen.queryByText(/não está mais disponível/)).not.toBeInTheDocument();
  });
});

describe('RemindersView, changing the lead time (frame s9, BR-007-20)', () => {
  it('opens the dialog with the date shown, saves the new lead time and confirms with the send time', async () => {
    const user = userEvent.setup();
    render(<RemindersView />);

    await user.click(
      screen.getByRole('button', {
        name: 'Editar antecedência: Casa em Ponta Negra, 1º Leilão, 1 dia',
      }),
    );
    const dialog = screen.getByRole('dialog', { name: 'Alterar antecedência' });
    expect(within(dialog).queryByRole('radio')).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: '3 dias' }));
    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }));

    expect(env.reminders.updateReminder).toHaveBeenCalledWith('r2', { leadMinutes: 4320 });
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Antecedência alterada: enviaremos em 06/12/2026 10:00 (horário de Brasília).',
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});

describe('RemindersView, deleting (DS-27, frame s10)', () => {
  const openDelete = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(
      screen.getByRole('button', {
        name: 'Excluir lembrete: Casa em Ponta Negra, 1º Leilão, 1 dia',
      }),
    );
    return screen.getByRole('alertdialog', { name: 'Excluir este lembrete?' });
  };

  it('asks first, names what is lost, says it cannot be undone, and focuses the safe action', async () => {
    const user = userEvent.setup();
    render(<RemindersView />);

    const dialog = await openDelete(user);

    expect(dialog).toHaveTextContent(
      'Você deixa de receber o aviso de 08/12/2026 10:00 (horário de Brasília) sobre 1º Leilão de Casa em Ponta Negra. Não dá para desfazer.',
    );
    expect(within(dialog).getByRole('button', { name: 'Cancelar' })).toHaveFocus();
    expect(env.reminders.deleteReminder).not.toHaveBeenCalled();
  });

  it('cancelling deletes nothing', async () => {
    const user = userEvent.setup();
    render(<RemindersView />);

    const dialog = await openDelete(user);
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));

    expect(env.reminders.deleteReminder).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
  });

  it('"Excluir lembrete" deletes it, says so, and moves focus to the next row', async () => {
    const user = userEvent.setup();
    render(<RemindersView />);

    const dialog = await openDelete(user);
    await user.click(within(dialog).getByRole('button', { name: 'Excluir lembrete' }));

    expect(env.reminders.deleteReminder).toHaveBeenCalledWith('r2');
    expect(await screen.findByRole('status')).toHaveTextContent('Lembrete excluído.');
    await waitFor(() =>
      expect(
        screen.getByRole('heading', { level: 2, name: 'Casa em Nova Parnamirim' }),
      ).toHaveFocus(),
    );
  });

  it('moves focus to the previous row when the last one is deleted (DS-21)', async () => {
    env.reminders.reminders = [PONTA, PARNAMIRIM];
    const user = userEvent.setup();
    render(<RemindersView />);

    await user.click(
      screen.getByRole('button', {
        name: 'Excluir lembrete: Casa em Nova Parnamirim, 2º Leilão, 1 dia',
      }),
    );
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Excluir lembrete' }),
    );

    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 2, name: 'Casa em Ponta Negra' })).toHaveFocus(),
    );
  });

  it('moves focus to the page title when the only row is deleted (DS-21)', async () => {
    env.reminders.reminders = [PONTA];
    const user = userEvent.setup();
    render(<RemindersView />);

    await user.click(
      screen.getByRole('button', {
        name: 'Excluir lembrete: Casa em Ponta Negra, 1º Leilão, 1 dia',
      }),
    );
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Excluir lembrete' }),
    );

    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 1, name: 'Lembretes' })).toHaveFocus(),
    );
  });

  it('keeps the dialog open with the reason when the API refuses (it was sent meanwhile)', async () => {
    env.reminders.deleteReminder.mockRejectedValue(new ApiError('REMINDER_ALREADY_SENT', {}, 409));
    const user = userEvent.setup();
    render(<RemindersView />);

    const dialog = await openDelete(user);
    await user.click(within(dialog).getByRole('button', { name: 'Excluir lembrete' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Este lembrete já foi enviado e não pode mais ser alterado.',
    );
    expect(screen.getByRole('alertdialog')).toBeVisible();
  });
});

describe('RemindersView, the states (DS-19, DS-15)', () => {
  it('with nothing scheduled shows how to create the first one, the tabs at zero', () => {
    env.reminders.reminders = [];
    render(<RemindersView />);

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('tab', { name: 'Agendados 0' })).toBeVisible();
    expect(
      screen.getByRole('heading', { level: 2, name: 'Você não tem lembretes agendados' }),
    ).toBeVisible();
    expect(
      screen.getByText(
        'Na página de um imóvel, escolha “Criar lembrete” para ser avisado antes de uma data do leilão.',
      ),
    ).toBeVisible();
    expect(screen.getByRole('link', { name: 'Buscar imóveis' })).toHaveAttribute('href', '/search');
  });

  it('has nothing scheduled but a history: the empty message is in "Agendados", the rows in "Histórico"', async () => {
    env.reminders.reminders = [SENT];
    const user = userEvent.setup();
    render(<RemindersView />);

    expect(screen.getByText('Você não tem lembretes agendados')).toBeVisible();
    await user.click(screen.getByRole('tab', { name: 'Histórico 1' }));
    expect(rows()).toHaveLength(1);
  });

  it('orders by the moment each row shows: a reminder sent late comes before one cancelled earlier, whatever its planned time (BR-007-20)', async () => {
    // planned for 01/11 but sent on 01/12, after the other one's planned time of 30/11
    env.reminders.reminders = [
      CANCELLED_UNAVAILABLE,
      { ...SENT, sendAt: '2026-11-01T13:00:00.000Z', sentAt: '2026-12-01T13:00:05.000Z' },
    ];
    const user = userEvent.setup();
    render(<RemindersView />);

    await user.click(screen.getByRole('tab', { name: 'Histórico 2' }));

    expect(rowTitles()).toEqual(['Casa em Pitimbu', 'Apartamento em Lagoa Nova']);
  });

  it('has an empty history said so', async () => {
    env.reminders.reminders = [PONTA];
    const user = userEvent.setup();
    render(<RemindersView />);

    await user.click(screen.getByRole('tab', { name: 'Histórico 0' }));

    expect(screen.getByText('Nenhum lembrete no histórico')).toBeVisible();
  });

  it('loading: skeleton rows under the one h1, and no tabs until the counts are known (frame s12)', async () => {
    env.reminders.loading = true;
    const { container } = render(<RemindersView />);

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1, name: 'Lembretes' })).toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Carregando lembretes' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('error: says the list could not be read, offers to try again, and shows no tabs and no empty message (frame s13)', async () => {
    env.reminders.loadFailed = true;
    env.reminders.reminders = [];
    const user = userEvent.setup();
    const { container } = render(<RemindersView />);

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByText('Não foi possível carregar seus lembretes')).toBeVisible();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    expect(screen.queryByText('Você não tem lembretes agendados')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    expect(env.reminders.refreshReminders).toHaveBeenCalled();
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe('RemindersView when another account takes over with the page open (SC-02)', () => {
  const EDIT = 'Editar antecedência: Casa em Ponta Negra, 1º Leilão, 1 dia';
  const DELETE = 'Excluir lembrete: Casa em Ponta Negra, 1º Leilão, 1 dia';

  // A shortcut: the key and the list are set in one update here. The provider changes the key
  // first and clears the list in the layout effect of the same commit, before anything is painted.
  const takeOver = (view: ReturnType<typeof render>) => {
    env.reminders.accountKey = 'b';
    env.reminders.reminders = [CANDELARIA];
    view.rerender(<RemindersView />);
  };

  const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((done, fail) => {
      resolve = done;
      reject = fail;
    });
    return { promise, resolve, reject };
  };

  const nothingLeft = () => {
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  };

  async function confirmDelete(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: DELETE }));
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Excluir lembrete' }),
    );
  }

  it('drops the confirmation of the previous account', async () => {
    const user = userEvent.setup();
    const view = render(<RemindersView />);
    await confirmDelete(user);
    expect(await screen.findByText('Lembrete excluído.')).toBeVisible();

    takeOver(view);

    expect(screen.queryByText('Lembrete excluído.')).not.toBeInTheDocument();
  });

  it.each([
    [EDIT, 'dialog'],
    [DELETE, 'alertdialog'],
  ])('closes the dialog opened by "%s"', async (button, role) => {
    const user = userEvent.setup();
    const view = render(<RemindersView />);
    await user.click(screen.getByRole('button', { name: button }));
    expect(screen.getByRole(role)).toBeVisible();

    takeOver(view);

    expect(screen.queryByRole(role)).not.toBeInTheDocument();
  });

  it.each(['done', 'refused'])(
    'ignores a removal of the previous account answered (%s) after the change',
    async (outcome) => {
      const answer = deferred<boolean>();
      env.reminders.deleteReminder.mockReturnValue(answer.promise);
      const user = userEvent.setup();
      const view = render(<RemindersView />);
      await confirmDelete(user);
      takeOver(view);

      await act(async () => {
        if (outcome === 'done') answer.resolve(true);
        else answer.reject(new ApiError('REMINDER_ALREADY_SENT', {}, 409));
      });

      nothingLeft();
    },
  );

  it('ignores a new lead time of the previous account saved after the change', async () => {
    const answer = deferred<Reminder>();
    env.reminders.updateReminder.mockReturnValue(answer.promise);
    const user = userEvent.setup();
    const view = render(<RemindersView />);
    await user.click(screen.getByRole('button', { name: EDIT }));
    const dialog = screen.getByRole('dialog', { name: 'Alterar antecedência' });
    await user.click(within(dialog).getByRole('button', { name: '3 dias' }));
    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }));
    takeOver(view);

    await act(async () => {
      answer.resolve({ ...PONTA, leadMinutes: 4320, sendAt: '2026-12-06T13:00:00.000Z' });
    });

    nothingLeft();
  });
});

// SPEC-008 BR-008-06 (frame F4b): a reminder cancelled because reminder e-mails were turned off.
describe('RemindersView: reminders cancelled with the e-mails off', () => {
  it('lists it in "Histórico" with the planned send time and the reason', async () => {
    env.reminders.reminders = [
      at(
        {
          _id: 'r-off',
          state: 'CANCELLED',
          cancelReason: 'REMINDER_EMAILS_OFF',
          sendAt: '2027-01-07T13:00:00.000Z',
        },
        '1',
        'Casa em Lagoa Nova',
      ),
    ];
    const user = userEvent.setup();
    render(<RemindersView />);

    await user.click(screen.getByRole('tab', { name: 'Histórico 1' }));

    const row = screen.getByRole('article', { name: 'Casa em Lagoa Nova' });
    expect(within(row).getByText('Cancelado')).toBeVisible();
    expect(within(row).getByText('Envio previsto para')).toBeVisible();
    expect(within(row).getByText('Lembretes por e-mail desligados nas preferências')).toBeVisible();
  });
});

// SPEC-008 BR-008-12, choice 14 A (frame F5e): after a one-click unsubscribe the scheduled reminders
// stay until their send time, and the list says so.
describe('RemindersView with reminder e-mails off', () => {
  const OFF = 'Os lembretes por e-mail estão desligados';
  const turnOn = () => screen.getByRole('button', { name: 'Ligar lembretes por e-mail' });
  const notice = async () => {
    const title = await screen.findByText((_, element) => element?.textContent === OFF, {
      selector: 'p',
    });
    return title.closest('[role="status"]') as HTMLElement;
  };

  it('warns how many scheduled reminders will be cancelled at their send time', async () => {
    preferences.enabled = false;
    const { container } = render(<RemindersView />);

    // three scheduled; the one being sent is left to its delivery
    expect(await notice()).toHaveTextContent(
      '3 lembretes agendados serão cancelados na hora do envio, se você não ligar os lembretes antes.',
    );
    expect(turnOn()).toBeVisible();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('says it of one reminder in the singular', async () => {
    preferences.enabled = false;
    env.reminders.reminders = [PONTA];
    render(<RemindersView />);

    expect(await notice()).toHaveTextContent(
      '1 lembrete agendado será cancelado na hora do envio, se você não ligar os lembretes antes.',
    );
  });

  it('says nothing while they are on', async () => {
    render(<RemindersView />);

    await waitFor(() => expect(preferences.fetch).toHaveBeenCalled());
    expect(screen.queryByText(/desligados/)).not.toBeInTheDocument();
  });

  it('neither asks nor warns with nothing scheduled', () => {
    preferences.enabled = false;
    env.reminders.reminders = [SENDING, SENT];
    render(<RemindersView />);

    expect(preferences.fetch).not.toHaveBeenCalled();
    expect(screen.queryByText(/desligados/)).not.toBeInTheDocument();
  });

  it('turns them on again: the warning goes and the page title takes the focus', async () => {
    preferences.enabled = false;
    const user = userEvent.setup();
    render(<RemindersView />);
    await notice();
    preferences.fetch.mockImplementation(async (url: string, init?: RequestInit) => {
      expect([url, init?.method]).toEqual(['/api/notifications/preferences', 'PUT']);
      expect(JSON.parse(init?.body as string)).toEqual({
        preferences: [{ eventType: 'PROPERTY_DATE_REMINDER', channel: 'EMAIL', enabled: true }],
      });
      return new Response(JSON.stringify({ preferences: [] }), { status: 200 });
    });

    await user.click(turnOn());

    expect(screen.queryByText(/desligados/)).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Lembretes' })).toHaveFocus();
  });

  // BR-008-38: nothing is left to warn about once they are on, wherever they were turned on
  it.each(['Cancelar', 'Salvar'])(
    'leaves once they are turned on in the edit form, closed with "%s"',
    async (closing) => {
      let enabled = false;
      preferences.fetch.mockImplementation((url: string, init?: RequestInit) => {
        if (url === '/api/notifications/preferences' && init?.method === 'PUT') {
          enabled = true;
          return Promise.resolve(
            new Response(JSON.stringify({ preferences: [] }), { status: 200 }),
          );
        }
        return fetchWithReminderEmails(enabled)(url, init);
      });
      const user = userEvent.setup();
      render(<RemindersView />);
      await notice();
      const [edit] = screen.getAllByRole('button', { name: /^Editar antecedência/ });
      await user.click(edit as HTMLElement);
      const dialog = await screen.findByRole('dialog');
      await user.click(
        await within(dialog).findByRole('button', { name: 'Ligar lembretes por e-mail' }),
      );
      await within(dialog).findByText(/Lembretes por e-mail ligados\./);

      // "Salvar" is off until the lead time changes
      if (closing === 'Salvar') {
        const amount = within(dialog).getByLabelText('Antecedência');
        await user.clear(amount);
        await user.type(amount, '2');
      }
      await user.click(within(dialog).getByRole('button', { name: closing }));

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      await waitFor(() => expect(screen.queryByText(/desligados/)).not.toBeInTheDocument());
    },
  );

  it('stays when the read after a form closes cannot be answered', async () => {
    preferences.enabled = false;
    const user = userEvent.setup();
    render(<RemindersView />);
    await notice();
    preferences.fetch.mockImplementation(async () => {
      throw new TypeError('Failed to fetch');
    });

    const [edit] = screen.getAllByRole('button', { name: /^Editar antecedência/ });
    await user.click(edit as HTMLElement);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(await notice()).toBeVisible();
  });

  it('keeps the button and says why when turning them on fails', async () => {
    preferences.enabled = false;
    const user = userEvent.setup();
    render(<RemindersView />);
    await notice();
    preferences.fetch.mockImplementation(
      async () => new Response(JSON.stringify({ code: 'UNKNOWN', context: {} }), { status: 500 }),
    );

    await user.click(turnOn());

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Não foi possível ligar os lembretes. Tente de novo.',
    );
    expect(turnOn()).toBeVisible();
  });
});
