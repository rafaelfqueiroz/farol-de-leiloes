// @vitest-environment node
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { createTranslator } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuctionRecord } from '@/lib/auction';
import messages from '@/messages/pt-BR.json';
import { LAST_UPDATE_TIMEOUT_MS } from '@/lib/last-update-server';
import { auctionRecord } from '@/test/auction-record';
import AuctionDetailPage, { generateMetadata } from './page';

// SPEC-005: the public property page is rendered on the server from GET /api/auctions/:code, read
// fresh at every request (the page says whether a property is still for sale, BR-005-23). It
// answers 404 for a code the API does not know (BR-005-24), keeps an off-sale property out of the
// search engines (owner decision j) and carries metadata built from safe fields only.
const env = vi.hoisted(() => ({ notFound: vi.fn() }));
const fetchMock = vi.fn();
const reportMock = vi.hoisted(() => vi.fn());

vi.mock('next/navigation', () => ({ notFound: env.notFound }));
// the translator of the real pt-BR catalogue, as the server API would hand it out
vi.mock('next-intl/server', () => ({
  getTranslations: async (namespace: string) =>
    createTranslator({ locale: 'pt-BR', messages, namespace: namespace as never }),
}));
vi.mock('@/lib/report-client-error', () => ({ reportClientError: reportMock }));
// `cache()` keeps one request's answer in a render; each test is its own request
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  cache: <T,>(fn: T) => fn,
}));

const SITE = 'https://faroldosleiloes.com.br';
const CODE = '1444400000001';

function anAuction(overrides: Partial<AuctionRecord> = {}): AuctionRecord {
  return auctionRecord({
    code: CODE,
    photoUrls: ['https://files.example.test/1.jpg'],
    description: 'Texto livre da Caixa: ligue 0800.',
    ...overrides,
  });
}

const LAST_UPDATE = '2026-12-01T10:42:00.000Z';

// The page reads two things from the API: the property and the last daily update (BR-005-17). Each
// request is answered by its own path, so a test sets one and leaves the other at its default.
const answers = {
  auction: () => Promise.resolve(new Response('{}', { status: 200 })),
  lastUpdate: () => Promise.resolve(new Response('{}', { status: 200 })),
};

function reply(status: number, body: unknown) {
  return () => Promise.resolve(new Response(JSON.stringify(body), { status }));
}

function backendAnswers(status: number, body: unknown) {
  answers.auction = reply(status, body);
}

function lastUpdateAnswers(answer: () => Promise<Response>) {
  answers.lastUpdate = answer;
}

const lastUpdateCall = () =>
  fetchMock.mock.calls.find(([url]) => String(url).endsWith('/auctions/last-update'));

beforeEach(() => {
  vi.stubEnv('BACKEND_API_URL', 'http://backend:3000');
  vi.stubGlobal('fetch', fetchMock);
  answers.lastUpdate = reply(200, { finishedAt: LAST_UPDATE });
  fetchMock.mockImplementation((url: string | URL) =>
    String(url).endsWith('/auctions/last-update') ? answers.lastUpdate() : answers.auction(),
  );
  env.notFound.mockReset();
  env.notFound.mockImplementation(() => {
    throw new Error('NEXT_NOT_FOUND');
  });
});

afterEach(() => {
  fetchMock.mockReset();
  reportMock.mockReset();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const params = (code: string) => ({ params: Promise.resolve({ code }) });

describe('data', () => {
  it('reads the property fresh at every request: no cache (BR-005-23)', async () => {
    backendAnswers(200, anAuction());

    await AuctionDetailPage(params(CODE));

    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(`http://backend:3000/api/auctions/${CODE}`);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ cache: 'no-store' });
    expect(fetchMock.mock.calls[0]?.[1]).not.toHaveProperty('next');
  });

  it('gives the request a timeout, so a hung backend fails fast instead of holding the render (BR-005-23)', async () => {
    backendAnswers(200, anAuction());

    await AuctionDetailPage(params(CODE));

    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it('fails the render, not a 404, when the request times out; the metadata stays out of the search engines', async () => {
    const timeout = () => new DOMException('The operation timed out.', 'TimeoutError');
    fetchMock.mockRejectedValueOnce(timeout());
    await expect(AuctionDetailPage(params(CODE))).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(env.notFound).not.toHaveBeenCalled();

    fetchMock.mockRejectedValueOnce(timeout());
    expect((await generateMetadata(params(CODE))).robots).toMatchObject({ index: false });
  });

  it('is not found for a code that is not a Caixa number, without asking the API (SC-10)', async () => {
    for (const code of ['..', 'a/b', '12', '1'.repeat(21), '12345a']) {
      await expect(AuctionDetailPage(params(code))).rejects.toThrow('NEXT_NOT_FOUND');
      expect((await generateMetadata(params(code))).title).toBe(
        'Leilão não encontrado | Farol dos Leilões',
      );
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is not found when the API does not know the code (BR-005-24)', async () => {
    backendAnswers(404, { code: 'AUCTION_NOT_FOUND', context: {} });

    await expect(AuctionDetailPage(params('1444400000099'))).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('fails the render, for the error page, when the API is unreachable or breaks: never a false 404', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    await expect(AuctionDetailPage(params(CODE))).rejects.toThrow('fetch failed');

    backendAnswers(500, { code: 'INTERNAL', context: {} });
    await expect(AuctionDetailPage(params(CODE))).rejects.toThrow();
    expect(env.notFound).not.toHaveBeenCalled();
  });
});

// BR-005-17, AC-16: the property page states the last successful daily update, read from the same
// endpoint as the search page, and never lets a failed or slow read break the page.
describe('last daily update', () => {
  const detailOf = (page: ReactNode) =>
    elementsOf(page).find((element) => 'auction' in element.props);

  it('hands the page the instant of the last successful daily update', async () => {
    backendAnswers(200, anAuction());

    const detail = detailOf(await AuctionDetailPage(params(CODE)));

    expect(detail?.props.lastUpdate).toBe(LAST_UPDATE);
    expect(String(lastUpdateCall()?.[0])).toBe('http://backend:3000/api/auctions/last-update');
  });

  it("reads it with the search page's revalidate, a timeout, and the property still no-store (BR-005-23)", async () => {
    backendAnswers(200, anAuction());

    await AuctionDetailPage(params(CODE));

    expect(lastUpdateCall()?.[1]).toMatchObject({ next: { revalidate: 300 } });
    expect(lastUpdateCall()?.[1]?.signal).toBeInstanceOf(AbortSignal);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ cache: 'no-store' });
  });

  it.each([
    ['a refusal', reply(500, { code: 'INTERNAL_ERROR', context: {} })],
    ['before the first update', reply(200, { finishedAt: null })],
    ['an answer that is not an instant', reply(200, { finishedAt: 5 })],
  ])('renders the page with no update for %s', async (_name, answer) => {
    backendAnswers(200, anAuction({ updatedAt: '2026-11-15T10:00:00.000Z' }));
    lastUpdateAnswers(answer);

    const detail = detailOf(await AuctionDetailPage(params(CODE)));

    // null, never the property's own `updatedAt` standing in for the daily update
    expect(detail?.props.lastUpdate).toBeNull();
    expect(reportMock).not.toHaveBeenCalled();
  });

  it('renders the page with no update when the read times out, without a report (BR-005-17)', async () => {
    backendAnswers(200, anAuction());
    lastUpdateAnswers(() =>
      Promise.reject(new DOMException('The operation timed out.', 'TimeoutError')),
    );

    const detail = detailOf(await AuctionDetailPage(params(CODE)));

    expect(detail?.props.lastUpdate).toBeNull();
    expect(reportMock).not.toHaveBeenCalled();
  });

  it('bounds the read with the shared LAST_UPDATE_TIMEOUT_MS (BR-005-17)', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    try {
      backendAnswers(200, anAuction());

      await AuctionDetailPage(params(CODE));

      expect(timeout).toHaveBeenCalledWith(LAST_UPDATE_TIMEOUT_MS);
    } finally {
      timeout.mockRestore();
    }
  });

  it('renders the page with no update when the API cannot be reached', async () => {
    backendAnswers(200, anAuction());
    lastUpdateAnswers(() => Promise.reject(new TypeError('fetch failed')));

    const detail = detailOf(await AuctionDetailPage(params(CODE)));

    expect(detail?.props.lastUpdate).toBeNull();
  });

  it('is still a 404 for an unknown property when the last update is known', async () => {
    backendAnswers(404, { code: 'AUCTION_NOT_FOUND', context: {} });

    await expect(AuctionDetailPage(params('1444400000099'))).rejects.toThrow('NEXT_NOT_FOUND');
  });
});

describe('generateMetadata', () => {
  it('titles the page with the property and the site, from safe fields only (no Caixa free text)', async () => {
    backendAnswers(
      200,
      anAuction({ address: { neighborhood: 'Ponta Negra', city: 'Natal', state: 'RN' } }),
    );

    const metadata = await generateMetadata(params(CODE));

    expect(metadata.title).toBe('Casa em Ponta Negra | Farol dos Leilões');
    // the place, and the current round's minimum price (R$ 187.500,00)
    expect(metadata.description).toMatch(/Natal\/RN.*Lance mínimo atual: R\$\s187\.500,00/);
    expect(metadata.description).not.toContain('Texto livre');
    expect(metadata.description).not.toContain('Título da Caixa');
  });

  it('leaves the price out when it is unknown', async () => {
    backendAnswers(200, anAuction({ currentMinimumPrice: null }));

    const metadata = await generateMetadata(params(CODE));

    expect(metadata.description).not.toMatch(/Lance mínimo/);
  });

  it('indexes a property that is for sale', async () => {
    backendAnswers(200, anAuction());

    const metadata = await generateMetadata(params(CODE));

    expect(metadata.robots).toBeUndefined();
  });

  it('keeps a property that is no longer for sale out of the search engines (BR-005-23, decision j)', async () => {
    backendAnswers(200, anAuction({ active: false }));

    const metadata = await generateMetadata(params(CODE));

    expect(metadata.robots).toMatchObject({ index: false });
  });

  it('points the canonical URL and the social cards at the public page, with our own photo', async () => {
    backendAnswers(200, anAuction({ imageUrl: 'https://caixa.example.test/legacy.jpg' }));

    const metadata = await generateMetadata(params(CODE));

    expect(metadata.alternates?.canonical).toBe(`${SITE}/auction/${CODE}`);
    expect(metadata.openGraph).toMatchObject({
      url: `${SITE}/auction/${CODE}`,
      locale: 'pt_BR',
      images: [{ url: 'https://files.example.test/1.jpg', width: 1200, height: 630 }],
    });
    expect(metadata.twitter).toMatchObject({ images: ['https://files.example.test/1.jpg'] });
  });

  it('sends no images when the property has no photo of ours', async () => {
    backendAnswers(200, anAuction({ photoUrls: [] }));

    const metadata = await generateMetadata(params(CODE));

    expect(metadata.openGraph).toMatchObject({ images: undefined });
    expect(metadata.twitter).toMatchObject({ images: undefined });
  });

  it('falls back to a generic place when there is no address', async () => {
    backendAnswers(200, anAuction({ propertyType: null, address: null, title: null }));

    const metadata = await generateMetadata(params(CODE));

    expect(metadata.title).toBe(`Imóvel ${CODE} | Farol dos Leilões`);
  });

  it('falls back to the Caixa title, as the page heading does, when the property type is unknown (SC-17)', async () => {
    backendAnswers(200, anAuction({ propertyType: null }));

    const metadata = await generateMetadata(params(CODE));

    expect(metadata.title).toBe('Título da Caixa | Farol dos Leilões');
  });

  it('says the property was not found when the API answers 404, and is not indexed', async () => {
    backendAnswers(404, { code: 'AUCTION_NOT_FOUND', context: {} });

    const metadata = await generateMetadata(params('1444400000099'));

    expect(metadata.title).toBe('Leilão não encontrado | Farol dos Leilões');
    expect(metadata.openGraph).toBeUndefined();
  });

  it('does not fail the render when the API is unreachable: the page itself shows the error', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));

    const metadata = await generateMetadata(params(CODE));

    expect(metadata.title).toBe('Imóvel em leilão | Farol dos Leilões');
  });
});

function elementsOf(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  const children = node.props.children as ReactNode;
  return [node, ...(Array.isArray(children) ? children : [children]).flatMap(elementsOf)];
}

function jsonLdOf(page: ReactNode) {
  const script = elementsOf(page).find((element) => element.type === 'script');
  return (script?.props.dangerouslySetInnerHTML as { __html: string }).__html;
}

describe('AuctionDetailPage', () => {
  it('hands the property to the page and describes it as schema.org JSON-LD from safe fields', async () => {
    backendAnswers(
      200,
      anAuction({ address: { street: 'Rua Teste, 10', city: 'Natal', state: 'RN' } }),
    );

    const page = await AuctionDetailPage(params(CODE));

    const detail = elementsOf(page).find((element) => 'auction' in element.props);
    expect(detail?.props.auction).toMatchObject({ code: CODE });
    expect(JSON.parse(jsonLdOf(page))).toMatchObject({
      '@type': 'Product',
      name: 'Casa em Natal/RN',
      offers: {
        // the current round's price stays the decimal string of the API (AR-17)
        price: '187500.00',
        priceCurrency: 'BRL',
        availability: 'https://schema.org/InStock',
        url: `${SITE}/auction/${CODE}`,
      },
      address: { streetAddress: 'Rua Teste, 10', addressLocality: 'Natal', addressRegion: 'RN' },
    });
    expect(jsonLdOf(page)).not.toContain('Texto livre');
  });

  it('marks a property that is no longer for sale as sold out', async () => {
    backendAnswers(200, anAuction({ active: false }));

    const page = await AuctionDetailPage(params(CODE));

    expect(JSON.parse(jsonLdOf(page)).offers.availability).toBe('https://schema.org/SoldOut');
  });

  it('escapes "<" in property text so it cannot close the script element (SC-17)', async () => {
    backendAnswers(200, anAuction({ address: { street: '</script><script>alert(1)</script>' } }));

    const page = await AuctionDetailPage(params(CODE));

    const html = jsonLdOf(page);
    expect(html).not.toContain('</script>');
    expect(html).toContain('\\u003c/script>');
  });
});
