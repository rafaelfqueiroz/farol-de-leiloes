import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders as render } from '@/test/render';
import RequestPage from './[id]/page';
import QueuePage from './page';

// SPEC-009 BR-009-12: both support screens are behind the admin check.
const env = vi.hoisted(() => ({ auth: {} as Record<string, unknown> }));
vi.mock('@/app/contexts/AuthContext', () => ({ useAuth: () => env.auth }));
vi.mock('next/navigation', () => ({ useParams: () => ({ id: '64b7f0000000000000000a01' }) }));
vi.mock('@/app/components/admin/SupportQueuePage', () => ({ default: () => <p>fila</p> }));
vi.mock('@/app/components/admin/SupportRequestPage', () => ({
  default: ({ id }: { id: string }) => <p>solicitação {id}</p>,
}));

beforeEach(() => {
  env.auth = { loading: false, isAdmin: true };
});

describe('/admin/support', () => {
  it('shows the queue and the request of the id in the address to an admin', () => {
    render(<QueuePage />);
    render(<RequestPage />);

    expect(screen.getByText('fila')).toBeVisible();
    expect(screen.getByText('solicitação 64b7f0000000000000000a01')).toBeVisible();
  });

  it.each([
    ['queue', QueuePage],
    ['request', RequestPage],
  ])('refuses the %s to anyone else', (_name, Page) => {
    env.auth = { loading: false, isAdmin: false };

    render(<Page />);

    expect(screen.getByRole('heading', { level: 1, name: 'Acesso restrito' })).toBeVisible();
  });
});
