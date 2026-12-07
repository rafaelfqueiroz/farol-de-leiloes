// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchLastUpdatedAt } from './last-update-server';

// BR-005-17, BR-004-24: one read of the last successful daily update for the search page and the
// property page. It never throws: a miss is null and the page leaves the line out.
const env = vi.hoisted(() => ({ backendFetch: vi.fn(), report: vi.fn() }));
vi.mock('@/lib/backend', () => ({ backendFetch: env.backendFetch }));
vi.mock('@/lib/report-client-error', () => ({ reportClientError: env.report }));

const answer = (body: unknown, status = 200) => ({ ok: status < 400, json: async () => body });

beforeEach(() => {
  env.backendFetch.mockReset();
  env.report.mockReset();
});
afterEach(() => vi.restoreAllMocks());

describe('fetchLastUpdatedAt', () => {
  it('gives the finish of the last update, read with a revalidate and no timeout by default', async () => {
    env.backendFetch.mockResolvedValue(answer({ finishedAt: '2026-12-01T10:42:00.000Z' }));

    await expect(fetchLastUpdatedAt('a page')).resolves.toBe('2026-12-01T10:42:00.000Z');
    expect(env.backendFetch).toHaveBeenCalledWith('/auctions/last-update', {
      next: { revalidate: 300 },
    });
  });

  it('bounds the read when given a timeout', async () => {
    env.backendFetch.mockResolvedValue(answer({ finishedAt: null }));

    await fetchLastUpdatedAt('a page', { timeoutMs: 2_000 });

    expect(env.backendFetch.mock.calls[0]?.[1].signal).toBeInstanceOf(AbortSignal);
  });

  // BR-005-17: the read shares Next's data-cache lock with the other page, and that wait comes before the
  // AbortSignal applies, so the bound has to be a timer around the whole read.
  it('is null once the timeout passes, even when the read ignores the abort signal', async () => {
    vi.useFakeTimers();
    try {
      env.backendFetch.mockImplementation(
        () =>
          new Promise((resolve) => {
            setTimeout(() => resolve(answer({ finishedAt: '2026-12-01T10:42:00.000Z' })), 10_000);
          }),
      );
      const read = fetchLastUpdatedAt('a page', { timeoutMs: 2_000 });

      await vi.advanceTimersByTimeAsync(2_000);

      await expect(read).resolves.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  // A timeout is silent whichever of the two bounds fires first: the timer (null) or the signal's
  // own rejection (TimeoutError, or AbortError when something else aborts it).
  it.each(['TimeoutError', 'AbortError'])(
    'is null, without a report, when the read rejects with a %s',
    async (name) => {
      env.backendFetch.mockRejectedValue(new DOMException('', name));

      await expect(fetchLastUpdatedAt('a page', { timeoutMs: 2_000 })).resolves.toBeNull();
      expect(env.report).not.toHaveBeenCalled();
    },
  );

  it('leaves no timer running when the read wins', async () => {
    vi.useFakeTimers();
    try {
      env.backendFetch.mockResolvedValue(answer({ finishedAt: '2026-12-01T10:42:00.000Z' }));

      await expect(fetchLastUpdatedAt('a page', { timeoutMs: 2_000 })).resolves.toBe(
        '2026-12-01T10:42:00.000Z',
      );
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['before the first update', answer({ finishedAt: null })],
    ['an answer that is not an instant', answer({ finishedAt: 5 })],
    ['a refusal', answer({ code: 'INTERNAL_ERROR' }, 500)],
  ])('is null for %s, without a report', async (_name, reply) => {
    env.backendFetch.mockResolvedValue(reply);

    await expect(fetchLastUpdatedAt('a page')).resolves.toBeNull();
    expect(env.report).not.toHaveBeenCalled();
  });

  it('is null and reports where, when the read fails', async () => {
    const error = new Error('down');
    env.backendFetch.mockRejectedValue(error);

    await expect(fetchLastUpdatedAt('a page')).resolves.toBeNull();
    expect(env.report).toHaveBeenCalledWith(error, { where: 'a page' });
  });

  it('still reports a failure that is not a timeout, when bounded', async () => {
    const error = new TypeError('fetch failed');
    env.backendFetch.mockRejectedValue(error);

    await expect(fetchLastUpdatedAt('a page', { timeoutMs: 2_000 })).resolves.toBeNull();
    expect(env.report).toHaveBeenCalledWith(error, { where: 'a page' });
  });
});
