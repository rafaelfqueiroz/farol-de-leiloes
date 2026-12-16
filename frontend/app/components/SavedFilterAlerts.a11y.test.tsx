import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedFilter } from '@/app/contexts/SavedFiltersContext';
import { ApiError } from '@/lib/api-error';
import { EMPTY_SEARCH } from '@/lib/search-query';
import { axe, renderWithProviders as render } from '@/test/render';
import {
  PREFERENCES,
  answer as preferencesAnswer,
  withEvent,
} from './notifications/notifications-test-support';
import SaveFilterDialog from './search/SaveFilterDialog';
import SavedFiltersView from './SavedFiltersView';

// TS-19, DS-22: axe in both schemes for the alert switch of the saved filters (SPEC-008 BR-008-14),
// kept apart from the behaviour tests because the runner is slow under coverage. Contrast is the
// token test's and the E2E's; jsdom cannot measure it (TESTING §5).
const env = vi.hoisted(() => ({
  saved: {} as Record<string, unknown>,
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

const filter = (id: string, name: string, on: boolean): SavedFilter => ({
  _id: id,
  name,
  filters: { state: 'RN', city: ['Natal'] },
  createdAt: '2026-11-18T12:00:00.000Z',
  updatedAt: '2026-11-18T12:00:00.000Z',
  alertsEnabled: on,
  alertsEnabledAt: on ? '2026-12-11T01:30:00.000Z' : null,
});

const fetchMock = vi.fn();
beforeEach(() => {
  env.saved = {
    savedFilters: [
      filter('f1', 'Casas em Natal', true),
      filter('f2', 'Apartamentos no Recife', false),
    ],
    loading: false,
    loadFailed: false,
    isAuthenticated: true,
    limit: 10,
    renameFilter: vi.fn(),
    deleteFilter: vi.fn(),
    saveFilter: vi.fn(),
    setFilterAlerts: vi.fn(),
    refreshFilters: vi.fn(async () => {}),
  };
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe.each(['light', 'dark'] as const)('saved filter alerts, axe (%s)', (scheme) => {
  it('has no violation in the list with a row on, a row off and the preference-off warning', async () => {
    fetchMock.mockResolvedValue(
      preferencesAnswer(withEvent(PREFERENCES, 'SAVED_FILTER_NEW_PROPERTIES', false)),
    );
    const { container } = render(<SavedFiltersView />, { scheme });
    await screen.findByText(/Você desligou este aviso/);

    expect(await axe(container)).toHaveNoViolations();
  });

  it.each([
    ['a failure', new ApiError('INTERNAL_ERROR', {}, 500)],
    ['a filter the search refuses', new ApiError('VALIDATION_FAILED', {}, 400)],
    ['too many changes', new ApiError('TOO_MANY_REQUESTS', {}, 429)],
  ])('has no violation in a row after %s', async (_name, error) => {
    fetchMock.mockResolvedValue(preferencesAnswer(PREFERENCES));
    (env.saved.setFilterAlerts as ReturnType<typeof vi.fn>).mockRejectedValue(error);
    const { container } = render(<SavedFiltersView />, { scheme });
    await userEvent
      .setup()
      .click(
        screen.getByRole('switch', { name: 'Avisar sobre novidades: Apartamentos no Recife' }),
      );
    await screen.findByRole('alert');

    expect(await axe(container)).toHaveNoViolations();
  });

  it('has no violation in the save dialog with the alerts checkbox', async () => {
    render(<SaveFilterDialog open search={EMPTY_SEARCH} onClose={vi.fn()} onSaved={vi.fn()} />, {
      scheme,
    });
    const dialog = screen.getByRole('dialog', { name: 'Salvar filtro' });
    await userEvent
      .setup()
      .click(within(dialog).getByRole('checkbox', { name: 'Avisar sobre novidades deste filtro' }));

    expect(await axe(dialog)).toHaveNoViolations();
  });

  it('has no violation in the save dialog once the filter is saved but the alerts failed', async () => {
    const user = userEvent.setup();
    (env.saved.saveFilter as ReturnType<typeof vi.fn>).mockResolvedValue({
      _id: 'n1',
      name: 'Natal',
    });
    (env.saved.setFilterAlerts as ReturnType<typeof vi.fn>).mockRejectedValue(
      new ApiError('INTERNAL_ERROR', {}, 500),
    );
    render(<SaveFilterDialog open search={EMPTY_SEARCH} onClose={vi.fn()} onSaved={vi.fn()} />, {
      scheme,
    });
    const dialog = screen.getByRole('dialog', { name: 'Salvar filtro' });
    await user.type(within(dialog).getByLabelText('Nome do filtro'), 'Natal');
    await user.click(
      within(dialog).getByRole('checkbox', { name: 'Avisar sobre novidades deste filtro' }),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Salvar' }));
    await within(dialog).findByRole('button', { name: 'Tentar de novo' });

    expect(await axe(dialog)).toHaveNoViolations();
  });
});
