// SPEC-005 journey 1 (TESTING §6): the public search, through the real screens of the stack: the
// web app, its BFF, the real API and the seeded catalog (backend/scripts/reference-workload,
// FIXTURE_AUCTIONS). A visitor filters by state, cities, type, payment methods and occupancy, sorts,
// pages, changes the page size and is asked for an account at the heart, and comes back to the same
// filtered page. On a desktop the filters are a column that applies at once; on the 360 px phone
// they are a full-screen dialog that applies on "Ver N imóveis" (decision c).
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { ACCOUNTS, FIXTURE_AUCTIONS } from './support/accounts';

const FILTERED_QUERY =
  'state=RN&city=Natal&city=Parnamirim&propertyType=Casa&paymentMethods=FGTS&paymentMethods=FINANCING&occupancy=UNOCCUPIED';

const isPhone = () => test.info().project.name === 'phone-360';

/** TS-23, BR-003-12, BR-003-14: axe (WCAG 2.1 AA) and no horizontal page scroll, where we are. */
async function check(page: Page) {
  // a skeleton or a dialog half in would be measured as it fades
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

/** The page's query string, in the order the page writes it. */
const queryOf = (page: Page) => () => new URL(page.url()).searchParams.toString();

/** Where the filters are: the column on a desktop, the dialog on the phone (opened here). */
async function filters(page: Page): Promise<Locator> {
  if (!isPhone()) return page.getByRole('complementary', { name: 'Filtros' });
  await page.getByRole('button', { name: /^Filtros/ }).click();
  return page.getByRole('dialog', { name: 'Filtros' });
}

/**
 * A choice of the filters is applied after a short step (the URL, or the draft, takes it), so it
 * is clicked and then waited for, never checked in one go: the next click starts from this one.
 */
async function choose(choice: Locator) {
  await choice.click();
  await expect(choice).toBeChecked();
}

/** On the phone the draft is applied by "Ver N imóveis"; on a desktop every change applied itself. */
async function applied(page: Page) {
  if (isPhone()) await page.getByRole('button', { name: /^Ver (\d+ )?imóve/ }).click();
}

const card = (page: Page, code: string) =>
  page.getByRole('article').filter({ has: page.locator(`a[href="/auction/${code}"]`) });

test.describe('BR-005-01..BR-005-11: a visitor searches with filters', () => {
  test('filters by state, cities, type, payment and occupancy, and sees the properties that match', async ({
    page,
  }) => {
    await page.goto('/search');
    await expect(page.getByRole('heading', { level: 1, name: 'Buscar imóveis' })).toBeVisible();
    // a visitor: the guest top bar, no saved filters
    await expect(page.getByRole('link', { name: 'Entrar' }).first()).toBeVisible();
    await expect(page.getByRole('article').first()).toBeVisible();
    await expect(page.getByLabel('Ordenar por')).toHaveValue('date_asc');
    await check(page);

    const panel = await filters(page);
    await expect(panel.getByLabel('Cidades')).toBeDisabled();
    await panel.getByLabel('Estado').selectOption('RN');
    await expect(panel.getByLabel('Cidades')).toBeEnabled();
    await panel.getByLabel('Cidades').click();
    for (const city of ['Natal', 'Parnamirim']) {
      const option = page.getByRole('option', { name: city });
      await option.click();
      await expect(option).toHaveAttribute('aria-selected', 'true');
    }
    await page.keyboard.press('Escape');
    await choose(panel.getByRole('checkbox', { name: 'Casa' }));
    await choose(panel.getByRole('checkbox', { name: 'FGTS' }));
    await choose(panel.getByRole('checkbox', { name: 'Financiamento' }));
    await choose(panel.getByRole('radio', { name: 'Desocupado' }));
    if (isPhone()) await check(page);
    await applied(page);

    await expect.poll(queryOf(page)).toBe(FILTERED_QUERY);
    const chips = page.getByRole('group', { name: 'Filtros aplicados' });
    await expect(chips.getByRole('button', { name: 'Remover filtro Estado: RN' })).toBeVisible();
    await expect(chips.getByRole('button', { name: 'Remover filtro Cidade: Natal' })).toBeVisible();

    // the matches: Natal's property (FGTS + financing, unoccupied) and the one whose occupancy is
    // unknown, which stays and says so (BR-005-27)...
    await expect(card(page, FIXTURE_AUCTIONS.RN_NATAL_FGTS_FINANCING)).toBeVisible();
    const unknown = card(page, FIXTURE_AUCTIONS.RN_NATAL_OCCUPANCY_UNKNOWN);
    await expect(unknown).toBeVisible();
    await expect(unknown.getByText('Ocupação não informada')).toBeVisible();
    // ...and none of the others: occupied, payment methods unknown, another state
    for (const code of [
      FIXTURE_AUCTIONS.RN_PARNAMIRIM_FGTS_ONLY,
      FIXTURE_AUCTIONS.RN_NATAL_PAYMENTS_UNKNOWN,
      FIXTURE_AUCTIONS.SFI_SECOND_ROUND_CURRENT,
    ]) {
      await expect(card(page, code)).toHaveCount(0);
    }
    await check(page);

    // a chip takes its filter away and the search follows
    await chips
      .getByRole('button', { name: 'Remover filtro Ocupação: Desocupado' })
      .locator('.MuiChip-deleteIcon')
      .click();
    await expect.poll(queryOf(page)).toBe(FILTERED_QUERY.replace('&occupancy=UNOCCUPIED', ''));
    await expect(card(page, FIXTURE_AUCTIONS.RN_NATAL_FGTS_FINANCING)).toBeVisible();
  });

  test('keeps the filters in the address: reloading and going back give the same search', async ({
    page,
  }) => {
    await page.goto(`/search?${FILTERED_QUERY}`);
    await expect(card(page, FIXTURE_AUCTIONS.RN_NATAL_FGTS_FINANCING)).toBeVisible();
    const panel = isPhone() ? page.getByRole('button', { name: /^Filtros, 5 aplicados$/ }) : null;
    if (panel) await expect(panel).toBeVisible();
    else {
      const column = page.getByRole('complementary', { name: 'Filtros' });
      await expect(column.getByLabel('Estado')).toHaveValue('RN');
      await expect(column.getByRole('radio', { name: 'Desocupado' })).toBeChecked();
    }

    await page.getByRole('button', { name: 'Limpar filtros' }).last().click();
    await expect.poll(queryOf(page)).toBe('');
    await page.goBack();
    await expect.poll(queryOf(page)).toBe(FILTERED_QUERY);
    await expect(card(page, FIXTURE_AUCTIONS.RN_NATAL_FGTS_FINANCING)).toBeVisible();
  });

  test('says so when nothing matches, and clears the filters', async ({ page }) => {
    await page.goto('/search?state=RN&minDiscount=90&occupancy=OCCUPIED');

    await expect(
      page.getByRole('heading', { name: 'Nenhum imóvel com esses filtros' }),
    ).toBeVisible();
    await check(page);
    await page.getByRole('button', { name: 'Limpar filtros' }).last().click();
    await expect.poll(queryOf(page)).toBe('');
    await expect(page.getByRole('article').first()).toBeVisible();
  });
});

test.describe('BR-005-12..BR-005-14: sort, pages and page size', () => {
  test('sorts, pages, and changes how many properties a page holds', async ({ page }) => {
    await page.goto('/search');
    await expect(page.getByRole('article')).toHaveCount(20);

    await page.getByLabel('Ordenar por').selectOption('price_asc');
    await expect.poll(queryOf(page)).toBe('sort=price_asc');
    await expect(page.getByLabel('Ordenar por')).toHaveValue('price_asc');

    await page.getByRole('button', { name: 'Ir para a página 2' }).click();
    await expect.poll(queryOf(page)).toBe('sort=price_asc&page=2');
    await expect(page.getByRole('button', { name: 'Página 2', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await check(page);

    // a new page size starts again from page 1
    await page.getByLabel('Por página', { exact: true }).selectOption('40');
    await expect.poll(queryOf(page)).toBe('sort=price_asc&pageSize=40');
    await expect(page.getByRole('article')).toHaveCount(40);
    await check(page);
  });
});

test.describe('BR-005-02, BR-005-03: the account prompt', () => {
  test('a visitor who favourites is invited to sign in and comes back to the same filtered page', async ({
    page,
  }) => {
    await page.goto(`/search?${FILTERED_QUERY}`);
    const target = card(page, FIXTURE_AUCTIONS.RN_NATAL_FGTS_FINANCING);
    await expect(target).toBeVisible();

    await target.getByRole('button', { name: /^Favoritar:/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Entre ou crie sua conta' });
    await expect(dialog).toBeVisible();
    await check(page);
    await dialog.getByRole('link', { name: 'Entrar' }).click();

    await expect(page).toHaveURL(/\/login\?next=/);
    await page.getByLabel('E-mail').fill(ACCOUNTS.investor.email);
    await page.getByLabel(/^Senha/).fill(ACCOUNTS.investor.password);
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();

    await expect.poll(() => new URL(page.url()).pathname).toBe('/search');
    await expect.poll(queryOf(page)).toBe(FILTERED_QUERY);
    await expect(card(page, FIXTURE_AUCTIONS.RN_NATAL_FGTS_FINANCING)).toBeVisible();
    // signed in now: the guest top bar's "Entrar" is gone
    await expect(page.getByRole('link', { name: 'Entrar' })).toHaveCount(0);
  });

  test('"Salvar filtro" asks a visitor for an account too', async ({ page }) => {
    await page.goto('/search?state=RN');
    await expect(page.getByRole('article').first()).toBeVisible();

    await page.getByRole('button', { name: 'Salvar filtro' }).filter({ visible: true }).click();

    await expect(page.getByRole('dialog', { name: 'Entre ou crie sua conta' })).toBeVisible();
    await page.getByRole('button', { name: 'Agora não' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
});

/** The codes of the property cards on the page, in the order shown (each card's first link). */
const codesOnPage = (page: Page) =>
  page
    .getByRole('article')
    .evaluateAll((cards) =>
      cards.map((c) => c.querySelector('a[href^="/auction/"]')?.getAttribute('href') ?? ''),
    );

test.describe('SPEC-005 acceptance criteria held by the seeded fixtures', () => {
  // the filter column and the URL are the same on the phone (the dialog only applies them later):
  // the criteria are about what the API answers, so a desktop run holds them
  test.skip(
    ({ viewport }) => (viewport?.width ?? 1280) < 500,
    'the criteria are read off the address; the phone dialog is covered above',
  );

  test('AC-11: a minimum discount of 40 % keeps the 40,00 % property and drops the 39,90 % one', async ({
    page,
  }) => {
    await page.goto('/search?state=RN&city=Natal&minDiscount=40&pageSize=60');
    await expect(card(page, FIXTURE_AUCTIONS.RN_NATAL_FGTS_FINANCING)).toBeVisible();
    await expect(card(page, FIXTURE_AUCTIONS.RN_NATAL_DISCOUNT_39_9)).toHaveCount(0);
    await page.goto('/search?state=RN&city=Natal&pageSize=60');
    await expect(card(page, FIXTURE_AUCTIONS.RN_NATAL_DISCOUNT_39_9)).toBeVisible();
  });

  test('AC-9: unknown payment methods are included with no payment filter and excluded with FGTS', async ({
    page,
  }) => {
    const unknown = card(page, FIXTURE_AUCTIONS.RN_NATAL_PAYMENTS_UNKNOWN);
    await page.goto('/search?state=RN&city=Natal&pageSize=60');
    await expect(card(page, FIXTURE_AUCTIONS.RN_NATAL_FGTS_FINANCING)).toBeVisible();
    await expect(unknown).toBeVisible();

    await page.goto('/search?state=RN&city=Natal&paymentMethods=FGTS&pageSize=60');
    await expect(card(page, FIXTURE_AUCTIONS.RN_NATAL_FGTS_FINANCING)).toBeVisible();
    await expect(unknown).toHaveCount(0);
  });

  test('AC-10: unknown occupancy stays with Ocupado and with Desocupado, marked as unknown', async ({
    page,
  }) => {
    const unknown = card(page, FIXTURE_AUCTIONS.RN_NATAL_OCCUPANCY_UNKNOWN);
    for (const [occupancy, other] of [
      ['OCCUPIED', FIXTURE_AUCTIONS.RN_NATAL_FGTS_FINANCING],
      ['UNOCCUPIED', FIXTURE_AUCTIONS.RN_NATAL_DISCOUNT_39_9],
    ] as const) {
      await page.goto(`/search?state=RN&city=Natal&occupancy=${occupancy}&pageSize=60`);
      await expect(unknown).toBeVisible();
      await expect(unknown.getByText('Ocupação não informada')).toBeVisible();
      // the property of the opposite occupancy is the one that leaves; the one of this occupancy stays
      if (occupancy === 'OCCUPIED') await expect(card(page, other)).toHaveCount(0);
      else await expect(card(page, other)).toBeVisible();
    }
  });

  test('AC-14: paging through a result set lists each property once, the undated ones last', async ({
    page,
  }) => {
    await page.goto('/search?state=RN&city=Natal');
    const heading = page.getByRole('heading', { level: 2, name: /^\d+ imóve(l|is)$/ });
    await expect(heading).toBeVisible();
    const total = Number((await heading.innerText()).match(/\d+/)?.[0]);
    expect(total).toBeGreaterThan(20); // more than one page, or there is nothing to page through
    expect(total).toBeLessThanOrEqual(80); // and a short run

    const seen: string[] = [];
    let previous: string[] = [];
    for (let number = 1; seen.length < total; number += 1) {
      if (number > 1) {
        await page.getByRole('button', { name: `Ir para a página ${number}` }).click();
        await expect.poll(() => codesOnPage(page)).not.toEqual(previous);
      }
      await expect.poll(async () => (await codesOnPage(page)).length).toBeGreaterThan(0);
      previous = await codesOnPage(page);
      seen.push(...previous);
    }
    expect(seen).toHaveLength(total);
    expect(new Set(seen).size).toBe(total);
    // a dated property (a round in 10 days) comes before the online direct sale with no date
    const natalDated = `/auction/${FIXTURE_AUCTIONS.RN_NATAL_FGTS_FINANCING}`;
    const natalUndated = `/auction/${FIXTURE_AUCTIONS.RN_NATAL_PAYMENTS_UNKNOWN}`;
    expect(seen.indexOf(natalDated)).toBeGreaterThanOrEqual(0);
    expect(seen.indexOf(natalUndated)).toBeGreaterThan(seen.indexOf(natalDated));
  });

  test('AC-15: the neighbourhoods offered for Natal leave out the one with no active property', async ({
    page,
  }) => {
    await page.goto('/search?state=RN&city=Natal');
    const column = page.getByRole('complementary', { name: 'Filtros' });
    await expect(column.getByLabel('Bairros')).toBeEnabled();
    await column.getByLabel('Bairros').click();
    await expect(page.getByRole('option', { name: 'Bairro 1', exact: true })).toBeVisible();
    await expect(page.getByRole('option', { name: 'Bairro Inativo' })).toHaveCount(0);
  });
});

test.describe('BR-005-17: when the data was last updated', () => {
  test('shows "Atualizado em" with the last completed update, in Brasília time', async ({
    page,
  }) => {
    await page.goto('/search');
    // the seeded Import Runs (import-runs.ts): the latest to complete its update ended on
    // 18/11/2026 at 08:47 Brasília, the 23rd's still being under way
    await expect(page.getByText(/^Atualizado em /)).toHaveText(
      'Atualizado em 18/11/2026 08:47 (horário de Brasília)',
    );
  });
});
