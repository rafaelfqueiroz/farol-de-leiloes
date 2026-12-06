import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api-error';
import type { SavedFilter } from '@/app/contexts/SavedFiltersContext';
import { axe, renderWithProviders as render } from '@/test/render';
import RenameFilterDialog from './RenameFilterDialog';

// SPEC-007 BR-007-09, BR-007-11 (frame s10, s11): rename, with the name in the field and the API's
// refusals under it, in their catalogue words (AR-39).
const env = vi.hoisted(() => ({
  saved: { renameFilter: vi.fn() },
}));

vi.mock('@/app/contexts/SavedFiltersContext', () => ({ useSavedFilters: () => env.saved }));
vi.mock('@/lib/report-client-error', () => ({ reportClientError: vi.fn() }));

const FILTER: SavedFilter = {
  _id: 'f1',
  name: 'natal casas',
  filters: { state: 'RN' },
  createdAt: '2026-11-18T12:00:00.000Z',
  updatedAt: '2026-11-18T12:00:00.000Z',
};

beforeEach(() => {
  env.saved.renameFilter = vi.fn();
});

describe('RenameFilterDialog', () => {
  it.each(['light', 'dark'] as const)(
    'opens on the field with the current name selected, and passes axe (%s)',
    async (scheme) => {
      render(<RenameFilterDialog filter={FILTER} onClose={vi.fn()} />, { scheme });

      const dialog = screen.getByRole('dialog', { name: 'Renomear filtro' });
      const field = screen.getByLabelText('Nome do filtro') as HTMLInputElement;
      expect(field).toHaveValue('natal casas');
      expect(field).toHaveFocus();
      expect(field.selectionStart).toBe(0);
      expect(field.selectionEnd).toBe('natal casas'.length);
      expect(
        screen.getByText('Maiúsculas e espaços nas pontas não contam como nomes diferentes.'),
      ).toBeVisible();
      expect(await axe(dialog)).toHaveNoViolations();
    },
  );

  it('renames with the trimmed name and closes', async () => {
    const user = userEvent.setup();
    env.saved.renameFilter.mockResolvedValue({ ...FILTER, name: 'Natal casas' });
    const onClose = vi.fn();
    render(<RenameFilterDialog filter={FILTER} onClose={onClose} />);

    await user.clear(screen.getByLabelText('Nome do filtro'));
    await user.type(screen.getByLabelText('Nome do filtro'), '  Natal casas ');
    await user.click(screen.getByRole('button', { name: 'Salvar nome' }));

    await waitFor(() => expect(env.saved.renameFilter).toHaveBeenCalledWith('f1', 'Natal casas'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('refuses an empty name inline and stays open (BR-007-09)', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<RenameFilterDialog filter={FILTER} onClose={onClose} />);

    await user.clear(screen.getByLabelText('Nome do filtro'));
    await user.type(screen.getByLabelText('Nome do filtro'), '   ');
    await user.click(screen.getByRole('button', { name: 'Salvar nome' }));

    expect(await screen.findByText('Digite um nome para o filtro.')).toBeVisible();
    expect(screen.getByLabelText('Nome do filtro')).toHaveAttribute('aria-invalid', 'true');
    expect(env.saved.renameFilter).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('shows the name-taken refusal under the field and stays open for another try (s11)', async () => {
    const user = userEvent.setup();
    env.saved.renameFilter.mockRejectedValue(new ApiError('SAVED_FILTER_NAME_TAKEN', {}, 409));
    const onClose = vi.fn();
    render(<RenameFilterDialog filter={FILTER} onClose={onClose} />);

    await user.clear(screen.getByLabelText('Nome do filtro'));
    await user.type(screen.getByLabelText('Nome do filtro'), 'ponta negra casas ');
    await user.click(screen.getByRole('button', { name: 'Salvar nome' }));

    expect(
      await screen.findByText('Já existe um filtro com este nome. Escolha outro nome.'),
    ).toBeVisible();
    expect(screen.getByLabelText('Nome do filtro')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('dialog', { name: 'Renomear filtro' })).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('says the filter is gone when the API no longer has it, and leaves the dialog open to cancel', async () => {
    const user = userEvent.setup();
    env.saved.renameFilter.mockRejectedValue(new ApiError('SAVED_FILTER_NOT_FOUND', {}, 404));
    render(<RenameFilterDialog filter={FILTER} onClose={vi.fn()} />);

    await user.type(screen.getByLabelText('Nome do filtro'), 'x');
    await user.click(screen.getByRole('button', { name: 'Salvar nome' }));

    expect(await screen.findByText('Este filtro salvo não existe mais.')).toBeVisible();
  });

  it('closes without asking anything on Cancelar', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<RenameFilterDialog filter={FILTER} onClose={onClose} />);

    await user.click(screen.getByRole('button', { name: 'Cancelar' }));

    expect(onClose).toHaveBeenCalled();
    expect(env.saved.renameFilter).not.toHaveBeenCalled();
  });
});
