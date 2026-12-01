// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchMaintenanceSnapshot, MAINTENANCE_TIMEOUT_MS } from './maintenance-server';
import { reportClientError } from './report-client-error';

vi.mock('./report-client-error', () => ({ reportClientError: vi.fn() }));

const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();

// The report is limited per process, so each test starts an hour after the one before it.
let clock = Date.parse('2026-11-18T00:00:00.000Z');

beforeEach(() => {
  clock += 3_600_000;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(clock);
  vi.stubEnv('BACKEND_API_URL', 'http://backend:3000');
  vi.stubGlobal('fetch', fetchMock.mockReset());
  vi.mocked(reportClientError).mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const reported = () =>
  vi.mocked(reportClientError).mock.calls.map(([error, context]) => ({
    message: (error as Error).message,
    where: context?.where,
  }));

describe('fetchMaintenanceSnapshot (SPEC-003 BR-003-03)', () => {
  it('reads the public endpoint, uncached and bounded, with no cookie or token', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    vi.setSystemTime(new Date('2026-11-18T15:00:00.000Z'));
    fetchMock.mockResolvedValue(
      Response.json({
        items: [
          {
            id: 'w1',
            startsAt: '2026-11-21T05:00:00.000Z',
            endsAt: '2026-11-21T07:00:00.000Z',
            announcedInTime: true,
            message: 'texto',
          },
        ],
      }),
    );

    await expect(fetchMaintenanceSnapshot()).resolves.toEqual({
      checkedAt: '2026-11-18T15:00:00.000Z',
      windows: [
        {
          id: 'w1',
          startsAt: '2026-11-21T05:00:00.000Z',
          endsAt: '2026-11-21T07:00:00.000Z',
          announcedInTime: true,
          inProgress: false,
        },
      ],
    });

    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('http://backend:3000/api/maintenance/upcoming');
    expect(init).toMatchObject({ cache: 'no-store', headers: { Accept: 'application/json' } });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(timeout).toHaveBeenCalledWith(MAINTENANCE_TIMEOUT_MS);
    expect(MAINTENANCE_TIMEOUT_MS).toBeLessThanOrEqual(1_000);
    expect(reportClientError).not.toHaveBeenCalled();
  });

  it.each([
    [
      'the backend answers an error',
      () => Promise.resolve(new Response('boom', { status: 500 })),
      'Backend answered 500',
    ],
    [
      'the backend cannot be reached',
      () => Promise.reject(new TypeError('fetch failed')),
      'fetch failed',
    ],
    [
      'the call takes too long',
      () => Promise.reject(new DOMException('The operation timed out.', 'TimeoutError')),
      'The operation timed out.',
    ],
    [
      'the body is not what was promised',
      () => Promise.resolve(Response.json({ items: [{ message: 'texto sigiloso' }] })),
      'Backend answered an unexpected body',
    ],
    [
      'the body is not JSON',
      () => Promise.resolve(new Response('texto sigiloso')),
      'Backend answered a body that is not JSON',
    ],
  ])('answers null and reports a fixed label when %s (SC-15)', async (_label, answer, message) => {
    fetchMock.mockImplementation(answer);

    await expect(fetchMaintenanceSnapshot()).resolves.toBeNull();

    expect(reported()).toEqual([{ message, where: 'maintenance banner' }]);
    expect(JSON.stringify(reported())).not.toContain('sigiloso');
  });

  it('reports the first failure, then at most once a minute while it goes on', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    const failAt = async (ms: number) => {
      vi.setSystemTime(clock + ms);
      await expect(fetchMaintenanceSnapshot()).resolves.toBeNull();
      return reported().length;
    };

    expect(await failAt(0)).toBe(1);
    expect(await failAt(1)).toBe(1);
    expect(await failAt(59_999)).toBe(1);
    expect(await failAt(60_000)).toBe(2);
    expect(await failAt(119_999)).toBe(2);
    expect(await failAt(120_000)).toBe(3);
  });
});
