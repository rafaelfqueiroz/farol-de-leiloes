// Test support of the SPEC-009 screens: a fake BFF keyed by "METHOD path", with obviously fake
// data (TS-27). A request nobody answers fails the test.
import { vi } from 'vitest';

export interface FakeAnswer {
  status?: number;
  body?: unknown;
}

type Answerer = FakeAnswer | ((body: unknown) => FakeAnswer | Promise<FakeAnswer>);

export function fakeBff(routes: Record<string, Answerer>) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ method, path, body });
    const answerer = routes[`${method} ${path}`];
    if (!answerer) throw new Error(`unexpected request ${method} ${path}`);
    const { status = 200, body: answer = {} } =
      typeof answerer === 'function' ? await answerer(body) : answerer;
    return new Response(JSON.stringify(answer), { status });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { calls, routes, fetchMock };
}

export const refusal = (code: string, status: number): FakeAnswer => ({
  status,
  body: { code, context: {} },
});

export const SUPPORT_ADDRESS = 'suporte.teste@example.test';

export const requestRow = (over: Record<string, unknown> = {}) => ({
  id: '64b7f0000000000000000a01',
  protocol: 'FL-2026-000123',
  subject: 'Dúvida sobre a cobrança do plano',
  createdAt: '2026-11-23T12:41:00.000Z',
  status: 'open',
  dataAccess: 'allowed',
  ...over,
});

export const pageOf = (items: unknown[], total = items.length, page = 1) => ({
  items,
  total,
  page,
  pageSize: 20,
});
