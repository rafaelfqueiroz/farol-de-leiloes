// SPEC-004 BR-004-27, BR-004-28: the admins' Import Runs through the real screens of the stack (the
// web app, its BFF, the API and a throwaway MongoDB). The stack runs no import: the rows are the
// seed's (backend/scripts/reference-workload/import-runs.ts). The layout switch is checked here
// because jsdom applies no container query.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ACCOUNTS, type E2eAccount } from './support/accounts';
import { NO_REUSE } from './support/api';

const CAPTION = 'Importações diárias da lista da Caixa, da mais recente para a mais antiga';
const REGION = 'Lista de importações, role para o lado para ver todas as colunas';

async function signIn(page: Page, account: E2eAccount) {
  const baseURL = test.info().project.use.baseURL;
  if (!baseURL) throw new Error('playwright.config.ts must set use.baseURL');
  const response = await page.request.post('/api/auth/login', {
    data: account,
    headers: { ...NO_REUSE, Origin: new URL(baseURL).origin },
  });
  expect(response.status()).toBe(200);
}

/** Waits until nothing moves: the sidebar and the rail slide when the width changes. */
async function settled(page: Page) {
  await page.waitForFunction(() =>
    document.getAnimations().every((animation) => animation.playState !== 'running'),
  );
}

/** TS-23, BR-003-12, BR-003-14: axe (WCAG 2.1 AA) and no horizontal page scroll, where we are. */
async function check(page: Page) {
  await settled(page);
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

const phone = () => test.info().project.name.startsWith('phone');

test.describe('BR-004-28: the admin reads the Import Runs', () => {
  test('newest first, with the reasons on request and a second page', async ({ page }) => {
    await signIn(page, ACCOUNTS.admin);
    await page.goto('/admin/imports');
    await expect(page.getByRole('heading', { level: 1, name: 'Importações' })).toBeVisible();

    const entries = phone()
      ? page.getByRole('list', { name: CAPTION }).getByRole('listitem', { name: /^Importação de/ })
      : page.getByRole('table', { name: CAPTION }).getByRole('rowheader');
    await expect(entries).toHaveCount(20);
    // BR-003-23: the cards name the zone in one line; the table does in its column header
    const zone = page.getByText('Horário de Brasília.', { exact: true });
    await expect(zone).toBeVisible({ visible: phone() });
    await expect(entries.first()).toContainText(phone() ? 'Em andamento' : '23/11/2026');
    // BR-004-23, BR-004-27: a successful run ends when its collection pass did, not at the apply
    const collected = phone()
      ? page.getByRole('listitem', { name: 'Importação de 17/11/2026' })
      : page.getByRole('row').filter({ hasText: '17/11/2026ter' });
    await expect(collected).toContainText('06:03–09:21');
    // BR-004-31: a holiday on a Sunday says so (the calendar), a plain Sunday does not
    await expect(page.getByText(phone() ? 'domingo · feriado' : 'dom · feriado')).toBeVisible();

    const toggle = page.getByRole('button', { name: 'Ver motivos da importação de 19/11/2026' });
    await toggle.click();
    await expect(
      page.getByRole('button', { name: 'Ocultar motivos da importação de 19/11/2026' }),
    ).toHaveAttribute('aria-expanded', 'true');
    await expect(
      page.getByRole('listitem').filter({ hasText: /^Download da lista: tempo esgotado\.$/ }),
    ).toBeVisible();
    await check(page);

    await page
      .getByRole('button', { name: phone() ? 'Próxima página' : 'Ir para a página 2' })
      .click();
    await expect(entries).toHaveCount(3);
    // the summary of the layout on screen; the other layout is not displayed
    await expect(page.getByText('21–23 de 23 importações').filter({ visible: true })).toBeVisible();
    await check(page);
  });

  test('the table scrolls inside its card with the date fixed; narrower, cards', async ({
    page,
  }) => {
    test.skip(phone(), 'the widths are set here');
    await signIn(page, ACCOUNTS.admin);
    const region = page.getByRole('region', { name: REGION });
    const overflow = () => region.evaluate((node) => node.scrollWidth - node.clientWidth);

    // 1280: the nine columns fit beside the sidebar
    await page.goto('/admin/imports');
    await expect(region).toBeVisible();
    expect(await overflow()).toBeLessThanOrEqual(0);

    // 768 to 1279: they scroll inside the card, never the page
    for (const width of [1024, 768]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(region).toBeVisible();
      await expect.poll(overflow).toBeGreaterThan(0);
      await settled(page);
      const date = region.getByRole('rowheader').first();
      const before = await date.boundingBox();
      await region.evaluate((node) => node.scrollTo({ left: node.scrollWidth }));
      expect((await date.boundingBox())?.x).toBe(before?.x);
      await expect(region.getByRole('button', { name: /^Ver motivos/ }).first()).toBeInViewport();
      await check(page);
      await region.evaluate((node) => node.scrollTo({ left: 0 }));
    }

    await page.setViewportSize({ width: 767, height: 900 });
    await expect(page.getByRole('list', { name: CAPTION })).toBeVisible();
    await expect(region).toBeHidden();
    await check(page);
  });
});

test.describe('BR-004-28: anyone else is refused', () => {
  test('on screen and by a direct request to the server', async ({ page }) => {
    const anonymous = await page.request.get('/api/admin/import-runs', { headers: NO_REUSE });
    expect(anonymous.status()).toBe(401);

    await signIn(page, ACCOUNTS.investor);
    await page.goto('/admin/imports');
    await expect(page.getByRole('heading', { level: 1, name: 'Acesso restrito' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Importações' })).toHaveCount(0);
    const refused = await page.request.get('/api/admin/import-runs', { headers: NO_REUSE });
    expect(refused.status()).toBe(403);
    expect(await refused.json()).toEqual({ code: 'FORBIDDEN', context: {} });
    await check(page);
  });
});
