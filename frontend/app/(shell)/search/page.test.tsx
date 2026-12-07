import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '@/messages/pt-BR.json';
import Page, { generateMetadata } from './page';

// SPEC-005 BR-005-01: the page is public and shows no results of its own: it hands the view the
// moment of the last update, and a skeleton stands in while the URL is read.
const env = vi.hoisted(() => ({ backendFetch: vi.fn(), report: vi.fn() }));

vi.mock('@/lib/backend', () => ({ backendFetch: env.backendFetch }));
vi.mock('@/lib/report-client-error', () => ({ reportClientError: env.report }));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: 'title' | 'description') => messages.search.meta[key],
}));
vi.mock('@/app/components/search/SearchView', () => ({
  default: ({ updatedAt }: { updatedAt: string | null }) => <p>{`view ${String(updatedAt)}`}</p>,
}));
vi.mock('@/app/components/search/SearchLoading', () => ({ default: () => <p>loading</p> }));

const answer = (body: unknown, status = 200) => ({
  ok: status < 400,
  status,
  json: async () => body,
});

beforeEach(() => {
  env.backendFetch.mockReset();
  env.report.mockReset();
});
afterEach(() => vi.restoreAllMocks());

describe('/search', () => {
  it('reads when the last update finished and gives it to the view', async () => {
    env.backendFetch.mockResolvedValue(answer({ finishedAt: '2026-12-01T10:42:00.000Z' }));

    render(await Page());

    expect(screen.getByText('view 2026-12-01T10:42:00.000Z')).toBeInTheDocument();
    expect(env.backendFetch).toHaveBeenCalledWith(
      '/auctions/last-update',
      expect.objectContaining({ next: { revalidate: 300 } }),
    );
  });

  it('bounds the read with the shared timeout (BR-005-17)', async () => {
    env.backendFetch.mockResolvedValue(answer({ finishedAt: null }));

    render(await Page());

    expect(env.backendFetch.mock.calls[0]?.[1].signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    ['before the first update', answer({ finishedAt: null })],
    ['an answer that is not an instant', answer({ finishedAt: 5 })],
    ['a refusal', answer({ code: 'INTERNAL_ERROR' }, 500)],
  ])('shows no update line for %s', async (_name, reply) => {
    env.backendFetch.mockResolvedValue(reply);

    render(await Page());

    expect(screen.getByText('view null')).toBeInTheDocument();
    expect(env.report).not.toHaveBeenCalled();
  });

  it('still opens when the API cannot be reached, and reports it', async () => {
    env.backendFetch.mockRejectedValue(new Error('down'));

    render(await Page());

    expect(screen.getByText('view null')).toBeInTheDocument();
    expect(env.report).toHaveBeenCalledWith(expect.any(Error), {
      where: 'search page last-update',
    });
  });

  it('names itself for search engines', async () => {
    expect(await generateMetadata()).toEqual({
      title: messages.search.meta.title,
      description: messages.search.meta.description,
    });
  });
});
