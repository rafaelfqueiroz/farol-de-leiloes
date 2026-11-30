import { screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders as render } from '@/test/render';
import Page from './page';

// SPEC-004 BR-004-28, SPEC-002 BR-002-23: only an admin gets the page; anyone else is told so and
// nothing is read.
const auth = vi.hoisted(() => ({ current: { loading: false, isAdmin: false } }));
vi.mock('@/app/contexts/AuthContext', () => ({ useAuth: () => auth.current }));
vi.mock('@/app/components/admin/ImportRunsPage', () => ({
  default: () => <p data-testid="imports" />,
}));

const fetchMock = vi.fn();
beforeEach(() => vi.stubGlobal('fetch', fetchMock));
afterEach(() => vi.unstubAllGlobals());

describe('/admin/imports', () => {
  it('shows a non-admin the access-restricted screen and reads nothing', () => {
    auth.current = { loading: false, isAdmin: false };
    render(<Page />);

    expect(screen.getByRole('heading', { level: 1, name: 'Acesso restrito' })).toBeVisible();
    expect(screen.queryByTestId('imports')).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('waits for the session before saying anything', () => {
    auth.current = { loading: true, isAdmin: false };
    render(<Page />);

    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    expect(screen.queryByText('Acesso restrito')).not.toBeInTheDocument();
  });

  it('shows an admin the list', () => {
    auth.current = { loading: false, isAdmin: true };
    render(<Page />);

    expect(screen.getByTestId('imports')).toBeInTheDocument();
  });
});
