import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import messages from '@/messages/pt-BR.json';
import { renderWithProviders as render } from '@/test/render';
import Support, { generateMetadata } from './page';

// SPEC-009 BR-009-01: the page is public: it renders for a visitor with no guard of its own.
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: 'title' | 'description') => messages.support.meta[key],
}));
vi.mock('@/app/contexts/AuthContext', () => ({
  useAuth: () => ({ user: null, loading: false, sessionLookupFailed: false }),
}));
vi.mock('@/app/components/support/use-support-email', () => ({
  useSupportEmail: () => ({ state: { name: 'loading' }, retry: vi.fn() }),
}));

describe('/support', () => {
  it('BR-009-01: shows the questions and the contact to a visitor, never a redirect', () => {
    render(<Support />);

    expect(screen.getByRole('heading', { level: 1, name: 'Suporte' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Perguntas frequentes' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Contato por e-mail' })).toBeVisible();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('names itself for search engines', async () => {
    expect(await generateMetadata()).toEqual({
      title: messages.support.meta.title,
      description: messages.support.meta.description,
    });
  });
});
