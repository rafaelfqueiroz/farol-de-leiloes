import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders as render } from '@/test/render';
import RecordPage from './[id]/page';
import SearchPage from './page';

// SPEC-009 BR-009-13: both account screens are behind the admin check.
const env = vi.hoisted(() => ({ auth: {} as Record<string, unknown> }));
vi.mock('@/app/contexts/AuthContext', () => ({ useAuth: () => env.auth }));
vi.mock('next/navigation', () => ({ useParams: () => ({ id: '64b7f0000000000000000a01' }) }));
vi.mock('@/app/components/admin/AccountRecordPage', () => ({
  default: ({ id }: { id: string }) => <p>registro {id}</p>,
}));

beforeEach(() => {
  env.auth = { loading: false, isAdmin: true, user: { _id: 'admin-1' } };
});

describe('/admin/accounts', () => {
  it('shows the search to an admin', () => {
    render(<SearchPage />);

    expect(screen.getByRole('heading', { level: 1, name: 'Contas' })).toBeVisible();
  });

  it('opens the record of the id in the address', () => {
    render(<RecordPage />);

    expect(screen.getByText('registro 64b7f0000000000000000a01')).toBeVisible();
  });

  it.each([
    ['search', SearchPage],
    ['record', RecordPage],
  ])('refuses the %s to anyone else', (_name, Page) => {
    env.auth = { loading: false, isAdmin: false, user: { _id: 'u1' } };

    render(<Page />);

    expect(screen.getByRole('heading', { level: 1, name: 'Acesso restrito' })).toBeVisible();
  });
});
