// SPEC-005 journey 2 (TESTING §6): the public property page, through the real screens of the stack
// (web app, BFF, API and the seeded catalog: backend/scripts/reference-workload, FIXTURE_AUCTIONS).
// States: active, second round current, details pending (nulls), collected with no lists, off sale,
// never imported. A visitor gets the account prompt at the heart (BR-005-02). TS-23: every state on
// the desktop and the 360 px phone, axe in light and dark, no horizontal scroll.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { FIXTURE_AUCTIONS } from './support/accounts';

const open = (code: string) => `/auction/${code}`;

/** TS-23, BR-003-12, BR-003-14: axe (WCAG 2.1 AA) and no horizontal page scroll, where we are. */
async function check(page: Page) {
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.playState !== 'running'),
  );
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(violations.map(({ id, nodes }) => ({ id, at: nodes.map((n) => n.target) }))).toEqual([]);
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
}

const section = (page: Page, name: string): Locator =>
  page.locator('section', { has: page.getByRole('heading', { level: 2, name, exact: true }) });

// While the page streams in, the same text can be in the document twice, once in a hidden
// placeholder: a plain `getByText` would then fail on strict mode before the swap.
const text = (page: Page, value: string): Locator =>
  page.getByText(value).filter({ visible: true });

const robots = (page: Page) => page.locator('meta[name="robots"]');

test.describe('an active property with every detail known', () => {
  const url = open(FIXTURE_AUCTIONS.RN_NATAL_FGTS_FINANCING);

  test('shows the price card, the rounds and every section under one h1 (BR-005-18, BR-005-19)', async ({
    page,
  }) => {
    const response = await page.goto(url);
    expect(response?.status()).toBe(200);

    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Casa em Bairro 1, Natal/RN');
    const panel = page.getByRole('complementary', { name: 'Preço e leilão' });
    await expect(panel).toContainText('Lance mínimo atual');
    await expect(panel).toContainText('R$ 120.000,00');
    await expect(panel).toContainText('40,0% de desconto');
    await expect(panel).toContainText('O Farol dos Leilões não faz lances nem pagamentos');

    const rounds = section(page, 'Leilões');
    await expect(rounds).toContainText('1º Leilão');
    await expect(rounds).toContainText('2º Leilão');
    await expect(rounds).toContainText('Atual');
    await expect(rounds).toContainText('Próximo');

    const payment = section(page, 'Formas de pagamento');
    await expect(payment).toContainText('FGTS');
    await expect(payment.getByText('Recursos próprios').locator('..')).toContainText('Não aceita');
    await expect(section(page, 'Ocupação')).toContainText('Desocupado');
    await expect(section(page, 'Documentos')).toContainText('Edital');
    await expect(robots(page)).toHaveCount(0);
  });

  test("links no stored address as it came: the Caixa link is only on Caixa's own origin", async ({
    page,
  }) => {
    await page.goto(url);

    // the seed's detailsUrl is on a `.test` host, so no link to it is drawn
    const hrefs = await page
      .locator('#app-content a')
      .evaluateAll((links) => links.map((link) => link.getAttribute('href')));
    expect(hrefs.filter((href) => href?.includes('caixa.example.test'))).toEqual([]);
  });

  test('has a back link to /search that no query parameter can redirect (#130)', async ({
    page,
  }) => {
    await page.goto(`${url}?returnUrl=https://other.example.test`);

    const back = page.getByRole('navigation', { name: 'Você está em' }).getByRole('link');
    await expect(back).toHaveAttribute('href', '/search');
  });

  test('asks a visitor for an account at the heart, and saves nothing (BR-005-02)', async ({
    page,
  }) => {
    await page.goto(url);

    await page.getByRole('button', { name: 'Adicionar aos favoritos' }).click();

    await expect(page.getByRole('dialog', { name: 'Entre ou crie sua conta' })).toBeVisible();
    await page.getByRole('button', { name: 'Agora não' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('offers no simulation or legal-analysis action', async ({ page }) => {
    await page.goto(url);

    await expect(page.getByText('Simular')).toHaveCount(0);
    await expect(page.getByText('Análise jurídica')).toHaveCount(0);
  });

  test.describe('accessibility', () => {
    for (const scheme of ['light', 'dark'] as const) {
      test(`axe in ${scheme}`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.goto(url);
        await check(page);
      });
    }
  });
});

test.describe('the second round is the current one', () => {
  const url = open(FIXTURE_AUCTIONS.SFI_SECOND_ROUND_CURRENT);

  test('prices the property on the current round, not the first (BR-005-19, #197)', async ({
    page,
  }) => {
    await page.goto(url);

    const panel = page.getByRole('complementary', { name: 'Preço e leilão' });
    await expect(panel).toContainText('R$ 140.000,00');
    await expect(panel).toContainText('44,0% de desconto');
    await expect(panel).not.toContainText('R$ 192.622,00');
    const rounds = section(page, 'Leilões');
    await expect(rounds).toContainText('Encerrado');
    await expect(rounds).toContainText('Atual');
  });

  test.describe('accessibility', () => {
    test('axe in light', async ({ page }) => {
      await page.emulateMedia({ colorScheme: 'light' });
      await page.goto(url);
      await check(page);
    });
  });
});

test.describe('a property whose details are not collected yet', () => {
  const url = open(FIXTURE_AUCTIONS.DETAILS_PENDING);

  test('says "Ainda não disponível", never empty, zero, no or unoccupied (BR-005-22, BR-005-27)', async ({
    page,
  }) => {
    await page.goto(url);

    await expect(
      text(page, 'Os detalhes deste imóvel ainda estão sendo coletados. Volte em breve.'),
    ).toBeVisible();
    await expect(text(page, 'Fotos ainda não disponíveis')).toBeVisible();
    await expect(page.getByRole('complementary', { name: 'Preço e leilão' })).toContainText(
      'Preço da lista da Caixa',
    );
    for (const name of ['Leilões', 'Formas de pagamento', 'Despesas', 'Documentos']) {
      await expect(section(page, name)).toContainText('Ainda não disponível');
    }
    await expect(section(page, 'Ocupação')).toContainText('Ocupação não informada');
    await expect(section(page, 'Ocupação')).not.toContainText('Desocupado');
    await expect(robots(page)).toHaveCount(0);
  });

  test.describe('accessibility', () => {
    for (const scheme of ['light', 'dark'] as const) {
      test(`axe in ${scheme}`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.goto(url);
        await check(page);
      });
    }
  });
});

test.describe('a property collected with no lists published', () => {
  const url = open(FIXTURE_AUCTIONS.COLLECTED_NO_LISTS);

  test('says "Não informado" where Caixa published none (BR-005-20)', async ({ page }) => {
    await page.goto(url);

    await expect(section(page, 'Formas de pagamento')).toContainText('Não informado');
    const expenses = section(page, 'Despesas');
    await expect(expenses).toContainText('Tributos (IPTU)');
    await expect(expenses).toContainText('Condomínio');
    await expect(expenses.getByText('Não informado')).toHaveCount(2);
    // an open-ended direct sale: a round with no end date
    await expect(section(page, 'Leilões')).toContainText('Sem data de encerramento');
  });

  test.describe('accessibility', () => {
    test('axe in light', async ({ page }) => {
      await page.emulateMedia({ colorScheme: 'light' });
      await page.goto(url);
      await check(page);
    });
  });
});

test.describe('a property no longer for sale', () => {
  for (const [name, code] of [
    ['dropped from the list', FIXTURE_AUCTIONS.UNAVAILABLE_30_DAYS],
    ['past its last round', FIXTURE_AUCTIONS.PAST_ROUND],
  ] as const) {
    test(`stays reachable, marked, with its last data and out of the search engines: ${name} (BR-005-23)`, async ({
      page,
    }) => {
      const response = await page.goto(open(code));
      expect(response?.status()).toBe(200);

      await expect(text(page, 'Este imóvel não está mais à venda')).toBeVisible();
      await expect(page.getByRole('complementary', { name: 'Preço e leilão' })).toContainText(
        'Último lance mínimo',
      );
      await expect(section(page, 'Leilões')).toContainText('Encerrado');
      await expect(robots(page).first()).toHaveAttribute('content', /noindex/);
    });
  }

  test.describe('accessibility', () => {
    for (const scheme of ['light', 'dark'] as const) {
      test(`axe in ${scheme}`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.goto(open(FIXTURE_AUCTIONS.UNAVAILABLE_30_DAYS));
        await check(page);
      });
    }
  });
});

test.describe('a property the platform never imported', () => {
  test('is a 404 with the number from the route, and a way back to the search (BR-005-24)', async ({
    page,
  }) => {
    // A real 404 status (BR-005-24): the page answers only after its one lookup, so nothing has
    // been streamed when `notFound()` runs. Next also marks the page "noindex".
    const response = await page.goto(open('0000000000000'));
    expect(response?.status()).toBe(404);
    await expect(robots(page).first()).toHaveAttribute('content', /noindex/);

    await expect(
      page.getByRole('heading', { level: 1, name: 'Imóvel não encontrado' }),
    ).toBeVisible();
    await expect(text(page, 'Não temos nenhum imóvel com o número 0000000000000.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Buscar imóveis' }).last()).toHaveAttribute(
      'href',
      '/search',
    );
  });

  test('is a 404 for an address that is not a Caixa number, without echoing it (SC-10)', async ({
    page,
  }) => {
    const response = await page.goto('/auction/abc');
    expect(response?.status()).toBe(404);
    await expect(robots(page).first()).toHaveAttribute('content', /noindex/);

    await expect(text(page, 'Não temos nenhum imóvel com este número.')).toBeVisible();
  });
});
