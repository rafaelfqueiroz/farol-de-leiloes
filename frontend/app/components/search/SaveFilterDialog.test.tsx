import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLayoutEffect } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api-error';
import { EMPTY_SEARCH } from '@/lib/search-query';
import { axe, renderWithProviders as render } from '@/test/render';
import SaveFilterDialog from './SaveFilterDialog';

// SPEC-005 BR-007-10: "Salvar filtro" says "saved" only when a filter was saved.
const env = vi.hoisted(() => ({
  saved: {
    isAuthenticated: true,
    accountKey: 'a' as string | null,
    saveFilter: vi.fn(),
    setFilterAlerts: vi.fn(),
    savedFilters: [] as unknown[],
    limit: null as number | null,
  },
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/search',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock('@/app/contexts/SavedFiltersContext', () => ({ useSavedFilters: () => env.saved }));
vi.mock('@/lib/report-client-error', () => ({ reportClientError: vi.fn() }));

beforeEach(() => {
  env.saved.isAuthenticated = true;
  env.saved.accountKey = 'a';
  env.saved.saveFilter = vi.fn();
  env.saved.setFilterAlerts = vi.fn();
  env.saved.savedFilters = [];
  env.saved.limit = null;
});

function Dialog({
  onSaved,
  onClose,
}: {
  onSaved: (name: string, alertsOn: boolean) => void;
  onClose: () => void;
}) {
  return <SaveFilterDialog open search={EMPTY_SEARCH} onClose={onClose} onSaved={onSaved} />;
}

describe('SaveFilterDialog', () => {
  it('reports a saved filter and closes', async () => {
    const user = userEvent.setup();
    env.saved.saveFilter.mockResolvedValue({ _id: '1', name: 'Natal' });
    const onSaved = vi.fn();
    const onClose = vi.fn();
    render(<Dialog onSaved={onSaved} onClose={onClose} />);

    await user.type(screen.getByLabelText('Nome do filtro'), 'Natal');
    await user.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    // the toast names the filter (frame s5); no alerts were asked for
    expect(onSaved).toHaveBeenCalledWith('Natal', false);
    expect(onClose).toHaveBeenCalled();
  });

  it('when the limit is reached, says so and links to "Gerenciar filtros" (frame s4)', async () => {
    const user = userEvent.setup();
    env.saved.saveFilter.mockRejectedValue(
      new ApiError('SAVED_FILTER_LIMIT_REACHED', { limit: 10 }, 409),
    );
    const onClose = vi.fn();
    render(<Dialog onSaved={vi.fn()} onClose={onClose} />);

    await user.type(screen.getByLabelText('Nome do filtro'), 'Natal');
    await user.click(screen.getByRole('button', { name: 'Salvar' }));

    expect(await screen.findByText(/Você atingiu o limite de 10 filtros salvos/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Gerenciar filtros' })).toHaveAttribute(
      'href',
      '/saved-filters',
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each(['light', 'dark'] as const)(
    'with the limit known and reached, opens already warning, with the field and "Salvar" off (frame s4, %s)',
    async (scheme) => {
      env.saved.limit = 2;
      env.saved.savedFilters = [{ _id: 'a' }, { _id: 'b' }];
      render(<Dialog onSaved={vi.fn()} onClose={vi.fn()} />, { scheme });

      const dialog = screen.getByRole('dialog', { name: 'Salvar filtro' });
      expect(
        within(dialog).getByText(
          'Você chegou ao limite de 2 filtros salvos. Exclua um para salvar outro.',
        ),
      ).toBeVisible();
      expect(within(dialog).getByRole('link', { name: 'Gerenciar filtros' })).toHaveAttribute(
        'href',
        '/saved-filters',
      );
      expect(within(dialog).getByLabelText('Nome do filtro')).toBeDisabled();
      expect(within(dialog).getByRole('button', { name: 'Salvar' })).toBeDisabled();
      expect(await axe(dialog)).toHaveNoViolations();
    },
  );

  it('at the limit, focus starts on "Gerenciar filtros", since the field is off (DS-21)', async () => {
    env.saved.limit = 1;
    env.saved.savedFilters = [{ _id: 'a' }];
    render(<Dialog onSaved={vi.fn()} onClose={vi.fn()} />);

    await waitFor(() =>
      expect(screen.getByRole('link', { name: 'Gerenciar filtros' })).toHaveFocus(),
    );
  });

  it('opens ready to save while the account is under the limit, or the limit is not known', () => {
    env.saved.limit = 2;
    env.saved.savedFilters = [{ _id: 'a' }];
    const under = render(<Dialog onSaved={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByLabelText('Nome do filtro')).toBeEnabled();
    expect(screen.queryByRole('link', { name: 'Gerenciar filtros' })).not.toBeInTheDocument();
    under.unmount();

    env.saved.limit = null;
    env.saved.savedFilters = [{ _id: 'a' }, { _id: 'b' }];
    render(<Dialog onSaved={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByLabelText('Nome do filtro')).toBeEnabled();
  });

  it('shows no link to manage filters for another refusal', async () => {
    const user = userEvent.setup();
    env.saved.saveFilter.mockRejectedValue(new ApiError('SAVED_FILTER_NAME_TAKEN', {}, 409));
    render(<Dialog onSaved={vi.fn()} onClose={vi.fn()} />);

    await user.type(screen.getByLabelText('Nome do filtro'), 'Natal');
    await user.click(screen.getByRole('button', { name: 'Salvar' }));

    expect(await screen.findByText(/Já existe um filtro com este nome/)).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Gerenciar filtros' })).not.toBeInTheDocument();
  });

  it('does not say "saved" when nothing was saved (no signed-in account): it closes and invites to sign in', async () => {
    const user = userEvent.setup();
    env.saved.saveFilter.mockResolvedValue(null);
    const onSaved = vi.fn();
    const onClose = vi.fn();
    render(<Dialog onSaved={onSaved} onClose={onClose} />);

    await user.type(screen.getByLabelText('Nome do filtro'), 'Natal');
    await user.click(screen.getByRole('button', { name: 'Salvar' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.queryByText(/Filtro salvo/)).not.toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Entrar' })).toBeInTheDocument();
  });

  it('closes when the account signs out while it is open', async () => {
    const onClose = vi.fn();
    const view = render(<Dialog onSaved={vi.fn()} onClose={onClose} />);
    expect(onClose).not.toHaveBeenCalled();

    env.saved.isAuthenticated = false;
    view.rerender(<Dialog onSaved={vi.fn()} onClose={onClose} />);

    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  // SPEC-008 BR-008-14 (frame "Salvar filtro", choice 5A): offer the alerts when saving
  describe('"Avisar sobre novidades deste filtro" (5A)', () => {
    const BOX = 'Avisar sobre novidades deste filtro';
    const SAVED = { _id: 'new-id', name: 'Natal' };

    async function fillAndSave(user: ReturnType<typeof userEvent.setup>, tick: boolean) {
      await user.type(screen.getByLabelText('Nome do filtro'), 'Natal');
      if (tick) await user.click(screen.getByRole('checkbox', { name: BOX }));
      await user.click(screen.getByRole('button', { name: 'Salvar' }));
    }

    it('is unchecked when the dialog opens, and says what ticking it does and does not do (BR-008-14)', () => {
      render(<Dialog onSaved={vi.fn()} onClose={vi.fn()} />);

      const box = screen.getByRole('checkbox', { name: BOX });
      expect(box).not.toBeChecked();
      expect(box).toHaveAccessibleDescription(
        'Você recebe os imóveis novos no resumo diário. Os que já aparecem na busca agora não contam como novos.',
      );
    });

    it('saves without touching the alerts when it is left unchecked', async () => {
      const user = userEvent.setup();
      env.saved.saveFilter.mockResolvedValue(SAVED);
      const onSaved = vi.fn();
      render(<Dialog onSaved={onSaved} onClose={vi.fn()} />);

      await fillAndSave(user, false);

      await waitFor(() => expect(onSaved).toHaveBeenCalledWith('Natal', false));
      expect(env.saved.setFilterAlerts).not.toHaveBeenCalled();
    });

    it('creates the filter, then turns its alerts on with the new id, and reports both', async () => {
      const user = userEvent.setup();
      env.saved.saveFilter.mockResolvedValue(SAVED);
      env.saved.setFilterAlerts.mockResolvedValue({ ...SAVED, alertsEnabled: true });
      const onSaved = vi.fn();
      const onClose = vi.fn();
      render(<Dialog onSaved={onSaved} onClose={onClose} />);

      await fillAndSave(user, true);

      await waitFor(() => expect(onSaved).toHaveBeenCalledWith('Natal', true));
      expect(env.saved.setFilterAlerts).toHaveBeenCalledWith('new-id', true);
      expect(env.saved.saveFilter.mock.invocationCallOrder[0]).toBeLessThan(
        env.saved.setFilterAlerts.mock.invocationCallOrder[0] as number,
      );
      expect(onClose).toHaveBeenCalled();
    });

    it('does not turn alerts on for a filter that was not created, and keeps the box as it was', async () => {
      const user = userEvent.setup();
      env.saved.saveFilter.mockRejectedValue(new ApiError('SAVED_FILTER_NAME_TAKEN', {}, 409));
      render(<Dialog onSaved={vi.fn()} onClose={vi.fn()} />);

      await fillAndSave(user, true);

      expect(await screen.findByText(/Já existe um filtro com este nome/)).toBeVisible();
      expect(env.saved.setFilterAlerts).not.toHaveBeenCalled();
      expect(screen.getByRole('checkbox', { name: BOX })).toBeChecked();
    });

    it('does not turn alerts on when nobody is signed in any more (nothing was saved)', async () => {
      const user = userEvent.setup();
      env.saved.saveFilter.mockResolvedValue(null);
      const onSaved = vi.fn();
      render(<Dialog onSaved={onSaved} onClose={vi.fn()} />);

      await fillAndSave(user, true);

      expect(await screen.findByRole('link', { name: 'Entrar' })).toBeInTheDocument();
      expect(env.saved.setFilterAlerts).not.toHaveBeenCalled();
      expect(onSaved).not.toHaveBeenCalled();
    });

    it('says the filter was saved without alerts when nobody is signed in by the time they are turned on', async () => {
      const user = userEvent.setup();
      env.saved.saveFilter.mockResolvedValue(SAVED);
      env.saved.setFilterAlerts.mockResolvedValue(null);
      const onSaved = vi.fn();
      render(<Dialog onSaved={onSaved} onClose={vi.fn()} />);

      await fillAndSave(user, true);

      await waitFor(() => expect(onSaved).toHaveBeenCalledWith('Natal', false));
    });

    it('is off with the rest of the form at the limit', () => {
      env.saved.limit = 1;
      env.saved.savedFilters = [{ _id: 'a' }];
      render(<Dialog onSaved={vi.fn()} onClose={vi.fn()} />);

      expect(screen.getByRole('checkbox', { name: BOX })).toBeDisabled();
    });

    describe('answers that belong to a previous account (the save dialog ignores them)', () => {
      type Deferred<T> = {
        promise: Promise<T>;
        resolve: (v: T) => void;
        reject: (e: unknown) => void;
      };
      function deferred<T>(): Deferred<T> {
        let resolve!: (v: T) => void;
        let reject!: (e: unknown) => void;
        const promise = new Promise<T>((done, fail) => {
          resolve = done;
          reject = fail;
        });
        return { promise, resolve, reject };
      }

      /** Account A submits with the box ticked, signs out, and account B signs in and types. */
      async function accountChangesDuring(stage: 'saving' | 'alerts') {
        const user = userEvent.setup();
        const saving = deferred<unknown>();
        const alerting = deferred<unknown>();
        env.saved.saveFilter.mockReturnValue(
          stage === 'saving' ? saving.promise : Promise.resolve(SAVED),
        );
        env.saved.setFilterAlerts.mockReturnValue(alerting.promise);
        const onSaved = vi.fn();
        const onClose = vi.fn();
        const view = render(<Dialog onSaved={onSaved} onClose={onClose} />);
        await fillAndSave(user, true);
        await waitFor(() =>
          expect(
            stage === 'saving' ? env.saved.saveFilter : env.saved.setFilterAlerts,
          ).toHaveBeenCalled(),
        );

        env.saved.isAuthenticated = false;
        view.rerender(<Dialog onSaved={onSaved} onClose={onClose} />);
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        env.saved.isAuthenticated = true;
        env.saved.accountKey = 'b';
        view.rerender(<Dialog onSaved={onSaved} onClose={onClose} />);
        await user.type(screen.getByLabelText('Nome do filtro'), 'Outro');
        return { saving, alerting, onSaved, onClose };
      }

      function expectUntouched(onSaved: () => void, onClose: ReturnType<typeof vi.fn>) {
        expect(onSaved).not.toHaveBeenCalled();
        // only the sign-out closed it: the new account's open dialog is neither closed nor wiped
        expect(onClose).toHaveBeenCalledTimes(1);
        const dialog = screen.getByRole('dialog', { name: 'Salvar filtro' });
        expect(within(dialog).getByLabelText('Nome do filtro')).toHaveValue('Outro');
        expect(within(dialog).queryByText(/salvo\./)).not.toBeInTheDocument();
        expect(
          within(dialog).queryByRole('button', { name: 'Tentar de novo' }),
        ).not.toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: 'Salvar' })).toBeEnabled();
      }

      it.each([
        ['an answer of null', (d: Deferred<unknown>) => d.resolve(null)],
        ['a failure', (d: Deferred<unknown>) => d.reject(new ApiError('INTERNAL_ERROR', {}, 500))],
        ['the filter', (d: Deferred<unknown>) => d.resolve({ ...SAVED, alertsEnabled: true })],
      ])('ignores %s of the alerts request that account A started', async (_name, settle) => {
        const { alerting, onSaved, onClose } = await accountChangesDuring('alerts');

        await act(async () => {
          settle(alerting);
          await alerting.promise.catch(() => undefined);
        });

        expectUntouched(onSaved, onClose);
      });

      it.each([
        ['the filter', (d: Deferred<unknown>) => d.resolve(SAVED)],
        ['null', (d: Deferred<unknown>) => d.resolve(null)],
        [
          'a refusal',
          (d: Deferred<unknown>) => d.reject(new ApiError('SAVED_FILTER_NAME_TAKEN', {}, 409)),
        ],
      ])(
        'ignores %s answered to the save that account A started, and turns no alerts on',
        async (_name, settle) => {
          const { saving, onSaved, onClose } = await accountChangesDuring('saving');

          await act(async () => {
            settle(saving);
            await saving.promise.catch(() => undefined);
          });

          expectUntouched(onSaved, onClose);
          expect(env.saved.setFilterAlerts).not.toHaveBeenCalled();
          expect(screen.queryByText(/Já existe um filtro/)).not.toBeInTheDocument();
          expect(screen.queryByRole('link', { name: 'Entrar' })).not.toBeInTheDocument();
        },
      );

      it('ignores an answer that arrives in the commit that moves the dialog to another account', async () => {
        const user = userEvent.setup();
        const alerting = deferred<unknown>();
        env.saved.saveFilter.mockResolvedValue(SAVED);
        env.saved.setFilterAlerts.mockReturnValue(alerting.promise);
        const onSaved = vi.fn();
        const onClose = vi.fn();
        // answers while the commit of the render for account B is still running (a layout effect), so
        // the answer is handled by the first microtask after the render and before anything later
        function AnswersAtCommit() {
          useLayoutEffect(() => alerting.resolve({ ...SAVED, alertsEnabled: true }), []);
          return null;
        }
        const view = render(<Dialog onSaved={onSaved} onClose={onClose} />);
        await fillAndSave(user, true);
        await waitFor(() => expect(env.saved.setFilterAlerts).toHaveBeenCalled());

        env.saved.accountKey = 'b';
        await act(async () => {
          view.rerender(
            <>
              <Dialog onSaved={onSaved} onClose={onClose} />
              <AnswersAtCommit />
            </>,
          );
        });
        await act(async () => {});

        expect(onSaved).not.toHaveBeenCalled();
      });

      it('ignores the retry that account A started', async () => {
        const user = userEvent.setup();
        env.saved.saveFilter.mockResolvedValue(SAVED);
        env.saved.setFilterAlerts.mockRejectedValueOnce(new ApiError('INTERNAL_ERROR', {}, 500));
        const retrying = deferred<unknown>();
        const onSaved = vi.fn();
        const onClose = vi.fn();
        const view = render(<Dialog onSaved={onSaved} onClose={onClose} />);
        await fillAndSave(user, true);
        env.saved.setFilterAlerts.mockReturnValueOnce(retrying.promise);
        await user.click(await screen.findByRole('button', { name: 'Tentar de novo' }));

        env.saved.isAuthenticated = false;
        view.rerender(<Dialog onSaved={onSaved} onClose={onClose} />);
        await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
        env.saved.isAuthenticated = true;
        env.saved.accountKey = 'b';
        view.rerender(<Dialog onSaved={onSaved} onClose={onClose} />);
        await user.type(screen.getByLabelText('Nome do filtro'), 'Outro');
        await act(async () => {
          retrying.resolve({ ...SAVED, alertsEnabled: true });
          await retrying.promise;
        });

        expectUntouched(onSaved, onClose);
      });
    });

    describe('when the alerts could not be turned on after the filter was saved', () => {
      async function failedOnce(error: unknown = new ApiError('INTERNAL_ERROR', {}, 500)) {
        const user = userEvent.setup();
        env.saved.saveFilter.mockResolvedValue(SAVED);
        env.saved.setFilterAlerts.mockRejectedValueOnce(error);
        const onSaved = vi.fn();
        const onClose = vi.fn();
        const view = render(<Dialog onSaved={onSaved} onClose={onClose} />);
        await fillAndSave(user, true);
        const dialog = await screen.findByRole('dialog', { name: 'Salvar filtro' });
        return { user, dialog, onSaved, onClose, view };
      }

      it('keeps the filter, says it was saved and that the alerts failed, and offers to try again', async () => {
        const { dialog, onSaved, onClose } = await failedOnce();

        expect(await within(dialog).findByText('Filtro “Natal” salvo.')).toBeVisible();
        expect(within(dialog).getByRole('alert')).toHaveTextContent(
          'Não foi possível ligar os alertas. Tente de novo.',
        );
        expect(within(dialog).getByRole('button', { name: 'Tentar de novo' })).toBeVisible();
        // the name field is gone: there is nothing left to save a second time
        expect(within(dialog).queryByLabelText('Nome do filtro')).not.toBeInTheDocument();
        expect(onClose).not.toHaveBeenCalled();
        expect(onSaved).not.toHaveBeenCalled();
      });

      it('"Tentar de novo" repeats only the alert request, never the creation, and finishes as a save with alerts', async () => {
        const { user, dialog, onSaved, onClose } = await failedOnce();
        env.saved.setFilterAlerts.mockResolvedValueOnce({ ...SAVED, alertsEnabled: true });

        await user.click(await within(dialog).findByRole('button', { name: 'Tentar de novo' }));

        await waitFor(() => expect(onSaved).toHaveBeenCalledWith('Natal', true));
        expect(env.saved.saveFilter).toHaveBeenCalledTimes(1);
        expect(env.saved.setFilterAlerts).toHaveBeenCalledTimes(2);
        expect(env.saved.setFilterAlerts).toHaveBeenLastCalledWith('new-id', true);
        expect(onClose).toHaveBeenCalled();
      });

      it('shows the failure again, still without a second filter, when the retry fails too', async () => {
        const { user, dialog, onSaved } = await failedOnce();
        env.saved.setFilterAlerts.mockRejectedValueOnce(new Error('Failed to fetch'));

        await user.click(await within(dialog).findByRole('button', { name: 'Tentar de novo' }));

        await waitFor(() => expect(env.saved.setFilterAlerts).toHaveBeenCalledTimes(2));
        expect(await within(dialog).findByRole('alert')).toHaveTextContent(
          'Não foi possível ligar os alertas. Tente de novo.',
        );
        expect(within(dialog).getByRole('button', { name: 'Tentar de novo' })).toBeEnabled();
        expect(env.saved.saveFilter).toHaveBeenCalledTimes(1);
        expect(onSaved).not.toHaveBeenCalled();
      });

      it('"Fechar" leaves the filter saved without alerts and says "Filtro salvo" through onSaved', async () => {
        const { user, dialog, onSaved, onClose } = await failedOnce();

        await user.click(await within(dialog).findByRole('button', { name: 'Fechar' }));

        expect(onClose).toHaveBeenCalled();
        expect(onSaved).toHaveBeenCalledWith('Natal', false);
        expect(env.saved.saveFilter).toHaveBeenCalledTimes(1);
      });

      it('closing with Escape counts as closing it (the filter is saved)', async () => {
        const { user, onSaved, onClose } = await failedOnce();

        await user.keyboard('{Escape}');

        await waitFor(() => expect(onClose).toHaveBeenCalled());
        expect(onSaved).toHaveBeenCalledWith('Natal', false);
      });

      it('moves focus to "Tentar de novo", since the field it was on is gone (DS-21)', async () => {
        const { dialog } = await failedOnce();

        await waitFor(() =>
          expect(within(dialog).getByRole('button', { name: 'Tentar de novo' })).toHaveFocus(),
        );
      });

      it('says to wait on 429 and still lets the person try again', async () => {
        const { dialog } = await failedOnce(new ApiError('TOO_MANY_REQUESTS', {}, 429));

        expect(await within(dialog).findByRole('alert')).toHaveTextContent(
          'Você mexeu nos alertas muitas vezes. Tente de novo em instantes.',
        );
        expect(within(dialog).getByRole('button', { name: 'Tentar de novo' })).toBeVisible();
      });

      it('explains a filter the search refuses and offers no retry that would be refused again', async () => {
        const { dialog } = await failedOnce(new ApiError('VALIDATION_FAILED', {}, 400));

        expect(await within(dialog).findByRole('alert')).toHaveTextContent(
          'Este filtro tem valores que a busca não aceita mais. Salve o filtro de novo pela busca para ligar os alertas.',
        );
        expect(
          within(dialog).queryByRole('button', { name: 'Tentar de novo' }),
        ).not.toBeInTheDocument();
        expect(within(dialog).getByRole('button', { name: 'Fechar' })).toBeVisible();
      });

      it('forgets the saved filter and the ticked box when the account changes, so the next account starts clean', async () => {
        const { dialog, view, onSaved, onClose } = await failedOnce();
        expect(await within(dialog).findByRole('button', { name: 'Tentar de novo' })).toBeVisible();

        env.saved.isAuthenticated = false;
        view.rerender(<Dialog onSaved={onSaved} onClose={onClose} />);
        await waitFor(() => expect(onClose).toHaveBeenCalled());
        env.saved.isAuthenticated = true;
        view.rerender(<Dialog onSaved={onSaved} onClose={onClose} />);

        const fresh = screen.getByRole('dialog', { name: 'Salvar filtro' });
        expect(within(fresh).getByLabelText('Nome do filtro')).toHaveValue('');
        expect(
          within(fresh).getByRole('checkbox', { name: 'Avisar sobre novidades deste filtro' }),
        ).not.toBeChecked();
        expect(within(fresh).queryByText(/salvo\./)).not.toBeInTheDocument();
        expect(
          within(fresh).queryByRole('button', { name: 'Tentar de novo' }),
        ).not.toBeInTheDocument();
        // closing by the account change is not a save: nothing is reported
        expect(onSaved).not.toHaveBeenCalled();
      });

      it('also starts clean when another account takes over with no sign-out in between', async () => {
        const { dialog, view, onSaved, onClose } = await failedOnce();
        expect(await within(dialog).findByRole('button', { name: 'Tentar de novo' })).toBeVisible();

        env.saved.accountKey = 'b';
        view.rerender(<Dialog onSaved={onSaved} onClose={onClose} />);

        await waitFor(() => expect(onClose).toHaveBeenCalled());
        const fresh = screen.getByRole('dialog', { name: 'Salvar filtro' });
        expect(within(fresh).getByLabelText('Nome do filtro')).toHaveValue('');
        expect(within(fresh).queryByText(/salvo\./)).not.toBeInTheDocument();
        expect(onSaved).not.toHaveBeenCalled();
      });

      it('stays on the saved screen when the list now reaches the limit', async () => {
        const { dialog, view, onSaved, onClose } = await failedOnce();
        expect(await within(dialog).findByText('Filtro “Natal” salvo.')).toBeVisible();

        // saving the filter filled the account's last place
        env.saved.limit = 1;
        env.saved.savedFilters = [{ _id: 'new-id' }];
        view.rerender(<Dialog onSaved={onSaved} onClose={onClose} />);

        expect(within(dialog).getByRole('button', { name: 'Tentar de novo' })).toBeVisible();
        expect(within(dialog).queryByText(/Você chegou ao limite/)).not.toBeInTheDocument();
      });
    });
  });
});
