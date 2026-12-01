import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { maintenanceSnapshot, maintenanceWindow } from '@/test/maintenance-fixtures';
import { axe, renderWithProviders } from '@/test/render';
import NotFound from './not-found';

const router = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => router }));
// The shell (top bar, navigation) has its own spec; here it only has to frame the state.
vi.mock('@/app/components/patterns/AppShell', () => ({
  default: ({ children, notice }: { children: ReactNode; notice?: ReactNode }) => (
    <main>
      {notice}
      {children}
    </main>
  ),
}));

// the maintenance notice of the 404 page asks the BFF once mounted
const fetchMock = vi.fn<() => Promise<Response>>();

beforeEach(() => {
  router.push.mockReset();
  fetchMock.mockReset().mockImplementation(() => new Promise(() => undefined));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

describe('root NotFound', () => {
  it('is a centred state whose title is the only h1, with a way back to the search', async () => {
    const { container } = renderWithProviders(<NotFound />);

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Página não encontrada' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('O conteúdo que você procura não existe ou não está mais disponível.'),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Buscar imóveis' }));
    expect(router.push).toHaveBeenCalledWith('/search');
    expect(await axe(container)).toHaveNoViolations();
  });

  it('explains that the page does not exist', async () => {
    const { container } = renderWithProviders(<NotFound />);

    expect(screen.getByRole('heading', { name: 'Página não encontrada' })).toBeVisible();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('takes the visitor back to the search', async () => {
    const user = userEvent.setup();
    renderWithProviders(<NotFound />);

    await user.click(screen.getByRole('button', { name: 'Buscar imóveis' }));

    expect(router.push).toHaveBeenCalledWith('/search');
  });

  it('announces maintenance too, as every shell page does (SPEC-003 BR-003-03)', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(Response.json(maintenanceSnapshot([maintenanceWindow()]))),
    );

    renderWithProviders(<NotFound />);

    const notice = await screen.findByRole('group', { name: 'Manutenção programada' });
    // found after the page loaded, so it is said (BR-003-14)
    expect(screen.getByRole('status')).toHaveTextContent('Manutenção programada. sáb.');
    // the approved frame (#3, DS-30): the notice is as wide as this reading-width page
    const slot = notice.parentElement as Element;
    expect(getComputedStyle(slot).maxWidth).toBe('720px');
  });
});
