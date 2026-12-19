// SPEC-007 journey (TESTING §6): saved filters through the real screens of the stack (web app, BFF
// and API). A signed-in investor saves a filter from the search, opens "Filtros salvos" from the
// sidebar, renames it (BR-007-11), is refused a name already used under any case or spacing
// (BR-007-09), applies it with "Ver imóveis" (BR-007-10) and deletes it behind the confirmation.
// TS-23: desktop and the 360 px phone, axe in light and dark, no horizontal scroll.
//
// ALERTS PATCH BUDGET (SPEC-008 BR-008-15, SC-04): the API allows 10 alert switches a minute per
// account. This file makes 5 per project run (the "turns it on" case twice, light and dark, and the
// on/off/dialog case three times), and the desktop and phone-360 runs go back to back on the same
// account, so together they sit at the limit. Do not add a switch here without lowering the count
// elsewhere.
// SPEC-008 BR-008-14: the alert switch on each row, its warning when the e-mail notice is off in the
// preferences, and the box of the save dialog.
//
// The seeded investor has no saved filters; the cases create their own and remove every filter of
// the account around each case. The search of a signed-in account lists them in its picker, so
// playwright.config.ts runs this file alone, after every other one.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ACCOUNTS } from './support/accounts';
import { NO_REUSE } from './support/api';

// the project is `saved-filters-phone-360` (playwright.config.ts)
const isPhone = () => test.info().project.name.endsWith('phone-360');

/** SC-02: the BFF refuses a state-changing request whose Origin is not the site's own. */
function origin(): string {
  const baseURL = test.info().project.use.baseURL;
  if (!baseURL) throw new Error('playwright.config.ts must set use.baseURL');
  return new URL(baseURL).origin;
}

async function signIn(page: Page) {
  const response = await page.request.post('/api/auth/login', {
    data: ACCOUNTS.investor,
    headers: { ...NO_REUSE, Origin: origin() },
  });
  expect(response.status()).toBe(200);
}

/** Removes every saved filter of the account: what the cases made, and nothing else is there. */
async function clearFilters(page: Page) {
  const list = await page.request.get('/api/saved-filters', { headers: NO_REUSE });
  expect(list.ok()).toBe(true);
  const { items } = (await list.json()) as { items: { _id: string }[] };
  for (const { _id } of items) {
    await page.request.delete(`/api/saved-filters/${_id}`, {
      headers: { ...NO_REUSE, Origin: origin() },
    });
  }
}

const NEW_PROPERTIES = 'SAVED_FILTER_NEW_PROPERTIES';

/** BR-008-02: sets the account's e-mail notice for new properties in saved filters. */
async function setNewPropertiesEmail(page: Page, enabled: boolean) {
  const response = await page.request.put('/api/notifications/preferences', {
    data: { preferences: [{ eventType: NEW_PROPERTIES, channel: 'EMAIL', enabled }] },
    headers: { ...NO_REUSE, Origin: origin() },
  });
  expect(response.ok(), 'saving the preference').toBe(true);
}

async function createFilter(page: Page, name: string, filters: Record<string, unknown>) {
  const response = await page.request.post('/api/saved-filters', {
    data: { name, filters },
    headers: { ...NO_REUSE, Origin: origin() },
  });
  expect(response.ok(), `saving ${name}`).toBe(true);
}

/** TS-23, BR-003-12: axe (WCAG 2.1 AA) and no horizontal page scroll, where we are. */
async function check(page: Page) {
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.playState !== 'running'),
  );
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(
    violations.map(({ id, nodes }) => ({ id, at: nodes.map((n) => [n.target, n.html]) })),
  ).toEqual([]);
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
}

/** The sidebar link on a desktop; on the phone the menu button opens the drawer that holds it. */
async function openFromSidebar(page: Page) {
  let nav = page.getByRole('navigation', { name: 'Principal' });
  if (isPhone()) {
    await page.getByRole('button', { name: 'Abrir menu' }).click();
    const menu = page.getByRole('dialog', { name: 'Menu' });
    await expect(menu).toBeVisible();
    nav = menu.getByRole('navigation', { name: 'Principal' });
    await expect(menu).toContainText('Filtros salvos');
  }
  await nav.getByRole('link', { name: 'Filtros salvos' }).click();
  await expect(page).toHaveURL(/\/saved-filters$/);
}

test.describe('saved filters', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeEach(async ({ page }) => {
    await signIn(page);
    await clearFilters(page);
  });

  test.afterEach(async ({ page }) => {
    await clearFilters(page);
    // the preference is the account's, not the case's: leave it as the seed has it (on)
    await setNewPropertiesEmail(page, true);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`saves from the search, renames, applies and deletes, in ${colorScheme}`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });

      // saves the search as it stands
      await page.goto('/search?state=RN&city=Natal&propertyType=Casa');
      await expect(page.getByRole('heading', { level: 1, name: 'Buscar imóveis' })).toBeVisible();
      await page.getByRole('button', { name: 'Salvar filtro' }).click();
      const save = page.getByRole('dialog', { name: 'Salvar filtro' });
      await save.getByLabel('Nome do filtro').fill('natal casas');
      await save.getByRole('button', { name: 'Salvar', exact: true }).click();
      await expect(page.getByText('Filtro “natal casas” salvo.')).toBeVisible();
      await expect(save).toHaveCount(0);

      // the sidebar leads to the page, which lists it
      await openFromSidebar(page);
      await expect(page.getByRole('heading', { level: 1, name: 'Filtros salvos' })).toBeVisible();
      await expect(page.getByText('1 de 10 filtros salvos.')).toBeVisible();
      const row = page.getByRole('article', { name: 'natal casas', exact: true });
      await expect(row).toContainText('Estado: RN · Cidade: Natal · Tipo: Casa');
      await expect(row).toContainText(/salvo em \d{2}\/\d{2}\/\d{4}/);
      await check(page);

      // a name that is already used, whatever its case and spaces, is refused under the field
      await createFilter(page, 'Ponta Negra casas', { state: 'RN' });
      await page.reload();
      await row.getByRole('button', { name: 'Renomear: natal casas' }).click();
      const rename = page.getByRole('dialog', { name: 'Renomear filtro' });
      await expect(rename.getByLabel('Nome do filtro')).toHaveValue('natal casas');
      await rename.getByLabel('Nome do filtro').fill('ponta negra casas ');
      await rename.getByRole('button', { name: 'Salvar nome' }).click();
      await expect(
        rename.getByText('Já existe um filtro com este nome. Escolha outro nome.'),
      ).toBeVisible();
      await check(page);

      // and a free one renames it
      await rename.getByLabel('Nome do filtro').fill('Natal casas 2');
      await rename.getByRole('button', { name: 'Salvar nome' }).click();
      await expect(rename).toHaveCount(0);
      const renamed = page.getByRole('article', { name: 'Natal casas 2', exact: true });
      await expect(renamed).toBeVisible();
      await expect(page.getByRole('article', { name: 'natal casas', exact: true })).toHaveCount(0);

      // "Ver imóveis" runs the search with what was saved
      await renamed.getByRole('link', { name: 'Ver imóveis: Natal casas 2' }).click();
      await expect(page).toHaveURL(/\/search\?state=RN&city=Natal&propertyType=Casa$/);
      await expect(page.getByRole('heading', { level: 1, name: 'Buscar imóveis' })).toBeVisible();

      // the search's picker only applies: a list of the filters with "Gerenciar filtros" at its foot,
      // and the page says the filter was applied as saved (frames s6, s7)
      let filters = page.getByRole('complementary', { name: 'Filtros' });
      if (isPhone()) {
        await page.getByRole('button', { name: /^Filtros/ }).click();
        filters = page.getByRole('dialog', { name: 'Filtros' });
      }
      await filters.getByRole('button', { name: /Filtros salvos/ }).click();
      const list = page.getByRole('menu', { name: 'Filtros salvos' });
      await expect(list.getByRole('menuitem', { name: 'Gerenciar filtros' })).toBeVisible();
      await page.getByRole('menuitemradio', { name: /Ponta Negra casas/ }).click();
      if (isPhone()) await page.getByRole('button', { name: /^Ver (\d+ )?imóve/ }).click();
      await expect(page.getByText('Filtro “Ponta Negra casas” aplicado')).toBeVisible();
      await check(page);

      // deleting asks first, then says it is done
      await openFromSidebar(page);
      await page.getByRole('button', { name: 'Excluir: Natal casas 2' }).click();
      const confirm = page.getByRole('alertdialog', { name: 'Excluir o filtro “Natal casas 2”?' });
      await expect(confirm).toBeVisible();
      await check(page);
      await confirm.getByRole('button', { name: 'Excluir filtro' }).click();
      await expect(page.getByText('Filtro “Natal casas 2” excluído.')).toBeVisible();
      await expect(page.getByRole('article', { name: 'Natal casas 2', exact: true })).toHaveCount(
        0,
      );
      await expect(
        page.getByRole('article', { name: 'Ponta Negra casas', exact: true }),
      ).toBeVisible();
      // focus did not fall to the page: it is on the row that took its place (DS-21)
      await expect(
        page.getByRole('heading', { level: 2, name: 'Ponta Negra casas' }),
      ).toBeFocused();
      await check(page);
    });

    test(`shows the alert switch on each row and turns it on, keeping it after a reload, in ${colorScheme}`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await createFilter(page, 'Casas em Natal', { state: 'RN', city: ['Natal'] });

      // 4A: the switch is on the row, off to begin with (BR-008-14)
      await page.goto('/saved-filters');
      const row = page.getByRole('article', { name: 'Casas em Natal', exact: true });
      const alerts = row.getByRole('switch', { name: 'Avisar sobre novidades: Casas em Natal' });
      await expect(alerts).not.toBeChecked();
      await expect(row.getByText('Alertas desligados')).toBeVisible();
      await expect(
        row.getByText('Ligue para receber os imóveis novos deste filtro no resumo diário.'),
      ).toBeVisible();
      await check(page);

      // turning it on shows the new state from the API's answer, with the day (Brasília) and no count
      await alerts.click();
      await expect(page.getByText('Alertas ligados em “Casas em Natal”')).toBeVisible();
      await expect(alerts).toBeChecked();
      await expect(alerts).toBeEnabled();
      await expect(row.getByText('Alertas ligados', { exact: true })).toBeVisible();
      await expect(row).toContainText(
        /Ligado em \d{2}\/\d{2}\/\d{4}\. Os imóveis de agora não contam como novos\./,
      );
      await check(page);

      // it is recorded: a reload says the same, and the e-mail notice is on, so there is no warning
      await page.reload();
      await expect(alerts).toBeChecked();
      await expect(row.getByText(/Você desligou este aviso/)).toHaveCount(0);
    });

    test(`shows the empty state with a way to the search, in ${colorScheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await page.goto('/saved-filters');

      await expect(page.getByRole('heading', { level: 1, name: 'Filtros salvos' })).toBeVisible();
      await expect(
        page.getByRole('heading', { level: 2, name: 'Você ainda não salvou nenhum filtro' }),
      ).toBeVisible();
      await check(page);
      await page.getByRole('link', { name: 'Buscar imóveis' }).first().click();
      await expect(page).toHaveURL(/\/search$/);
    });
  }

  test('warns when the e-mail notice is off, turns the alerts off, and offers them in the save dialog', async ({
    page,
  }) => {
    await createFilter(page, 'Casas em Natal', { state: 'RN', city: ['Natal'] });
    await page.goto('/saved-filters');
    const row = page.getByRole('article', { name: 'Casas em Natal', exact: true });
    const alerts = row.getByRole('switch', { name: 'Avisar sobre novidades: Casas em Natal' });
    await alerts.click();
    await expect(alerts).toBeChecked();
    await expect(alerts).toBeEnabled();

    // 6A: with the notice off in the preferences the row says no e-mail is sent, and links there
    await setNewPropertiesEmail(page, false);
    await page.reload();
    await expect(
      row.getByText('Você desligou este aviso nas preferências, então nenhum e-mail é enviado.'),
    ).toBeVisible();
    await expect(row.getByRole('link', { name: 'Abrir notificações' })).toHaveAttribute(
      'href',
      '/profile/notifications',
    );
    await check(page);

    // turning it off ends the alerts, and with them the warning
    await alerts.click();
    await expect(page.getByText('Alertas desligados em “Casas em Natal”')).toBeVisible();
    await expect(alerts).not.toBeChecked();
    await expect(row.getByText('Alertas desligados', { exact: true })).toBeVisible();
    await expect(row.getByText(/Você desligou este aviso/)).toHaveCount(0);
    await page.reload();
    await expect(alerts).not.toBeChecked();

    // 5A: the save dialog offers them, unchecked, and saves the filter with them on when ticked
    await page.goto('/search?state=RN&city=Natal&propertyType=Casa');
    await expect(page.getByRole('heading', { level: 1, name: 'Buscar imóveis' })).toBeVisible();
    await page.getByRole('button', { name: 'Salvar filtro' }).click();
    const save = page.getByRole('dialog', { name: 'Salvar filtro' });
    const box = save.getByRole('checkbox', { name: 'Avisar sobre novidades deste filtro' });
    await expect(box).not.toBeChecked();
    await expect(
      save.getByText(
        'Você recebe os imóveis novos no resumo diário. Os que já aparecem na busca agora não contam como novos.',
      ),
    ).toBeVisible();
    await save.getByLabel('Nome do filtro').fill('Casas com alerta');
    await check(page);
    await box.check();
    await save.getByRole('button', { name: 'Salvar', exact: true }).click();
    await expect(page.getByText('Filtro “Casas com alerta” salvo. Alertas ligados.')).toBeVisible();
    await expect(save).toHaveCount(0);

    await page.goto('/saved-filters');
    await expect(
      page
        .getByRole('article', { name: 'Casas com alerta', exact: true })
        .getByRole('switch', { name: 'Avisar sobre novidades: Casas com alerta' }),
    ).toBeChecked();
    await expect(alerts).not.toBeChecked();
    await check(page);
  });
});
