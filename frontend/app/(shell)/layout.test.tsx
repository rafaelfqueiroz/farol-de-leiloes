import { screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchMaintenanceSnapshot } from '@/lib/maintenance-server';
import { maintenanceSnapshot, maintenanceWindow } from '@/test/maintenance-fixtures';
import { renderWithProviders } from '@/test/render';
import ShellLayout from './layout';

// SPEC-003 BR-003-03: the shell reads the windows on the server, so the notice is in the first
// paint. The shell itself and the account banners have their own specs.
vi.mock('@/lib/maintenance-server', () => ({ fetchMaintenanceSnapshot: vi.fn() }));
vi.mock('@/app/components/account/EmailVerificationBanner', () => ({ default: () => null }));
vi.mock('@/app/components/plans/BillingBanner', () => ({ default: () => null }));
vi.mock('@/app/components/patterns/AppShell', () => ({
  default: ({ children, notice }: { children: ReactNode; notice?: ReactNode }) => (
    <main>
      {notice}
      {children}
    </main>
  ),
}));

afterEach(() => vi.unstubAllGlobals());

const renderLayout = async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise(() => undefined)),
  );
  return renderWithProviders(await ShellLayout({ children: <h1>Página</h1> }));
};

describe('(shell) layout', () => {
  it('puts the announced maintenance above the page', async () => {
    vi.mocked(fetchMaintenanceSnapshot).mockResolvedValue(
      maintenanceSnapshot([maintenanceWindow()]),
    );

    await renderLayout();

    const notice = screen.getByRole('group', { name: 'Manutenção programada' });
    expect(notice.compareDocumentPosition(screen.getByRole('heading'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    // it was in the page that loaded: nothing to say (BR-003-14)
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('shows the page alone when the windows cannot be read', async () => {
    vi.mocked(fetchMaintenanceSnapshot).mockResolvedValue(null);

    await renderLayout();

    expect(screen.getByRole('heading', { name: 'Página' })).toBeInTheDocument();
    // nothing shown, and the announcer waits, empty, for the next check
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });
});
