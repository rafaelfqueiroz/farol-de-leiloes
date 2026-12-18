// SPEC-007 journey (TESTING §6): reminders through the real screens of the stack (web app, BFF, API
// and the seeded catalog: backend/scripts/reference-workload, FIXTURE_AUCTIONS). A signed-in
// investor opens a property with two dates ahead, creates a reminder for the 2nd round a week
// before (BR-007-13..15, DL-007-06), finds it under "Agendados" on /reminders with the right send
// time in Brasília (BR-007-17), changes its lead time (BR-007-20) and deletes it after the
// confirmation (DS-27). TS-23: desktop and the 360 px phone, axe in light and dark, no horizontal
// scroll.
//
// The reminder shows as a count in the sidebar, so playwright.config.ts runs this file alone, after
// every other one, so no other case sees that count; each case removes what it created.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ACCOUNTS, FIXTURE_AUCTIONS } from './support/accounts';
import { NO_REUSE } from './support/api';

// two rounds, 10 and 25 days after the seed's reference day, both at 10h00 in Brasília
const CODE = FIXTURE_AUCTIONS.RN_NATAL_FGTS_FINANCING;
const SECOND_ROUND = '2º Leilão';
const DAY_MS = 86_400_000;

interface ReminderBody {
  _id: string;
  roundLabel: string | null;
  dateAt: string | null;
  leadMinutes: number | null;
  sendAt: string;
  state: string;
}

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

async function remindersOfAccount(page: Page): Promise<ReminderBody[]> {
  const response = await page.request.get('/api/reminders?page=1&pageSize=100', {
    headers: NO_REUSE,
  });
  expect(response.ok()).toBe(true);
  return ((await response.json()) as { items: ReminderBody[] }).items;
}

async function clearReminders(page: Page) {
  for (const reminder of await remindersOfAccount(page)) {
    await page.request.delete(`/api/reminders/${reminder._id}`, {
      headers: { ...NO_REUSE, Origin: origin() },
    });
  }
}

/**
 * `dd/MM/yyyy HH:mm` in Brasília, worked out by hand and not with the app's formatter: Brasília is
 * UTC-3 all year (no daylight saving time since 2019), so it is the instant three hours back, read
 * in UTC.
 */
function brasilia(iso: string): string {
  const wall = new Date(Date.parse(iso) - 3 * 3_600_000);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(wall.getUTCDate())}/${two(wall.getUTCMonth() + 1)}/${wall.getUTCFullYear()} ${two(wall.getUTCHours())}:${two(wall.getUTCMinutes())}`;
}

/**
 * The property page for the signed-in investor. The page is server-rendered for anyone, and the
 * browser learns who is signed in a moment after it loads: until then "Criar lembrete" would open
 * the invitation to sign in, so the case waits for the account menu.
 */
async function openProperty(page: Page) {
  await page.goto(`/auction/${CODE}`);
  await expect(page.getByRole('button', { name: /conta de/i })).toBeVisible();
}

/** TS-23, BR-003-12: axe (WCAG 2.1 AA) and no horizontal page scroll, where we are. */
async function check(page: Page) {
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.playState !== 'running'),
  );
  const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
  // Issue #262: the sidebar item names itself "Lembretes, 1 próximos" by aria-label while its
  // visible text is "Lembretes" and an aria-hidden count, which axe reports as
  // label-content-name-mismatch as soon as the count shows. The item is left out of the main
  // analysis and checked on its own below with only that rule off. Both go when #262 lands.
  const REMINDERS_LINK = 'nav[aria-label="Principal"] a[href="/reminders"]';
  const { violations } = await new AxeBuilder({ page })
    .withTags(TAGS)
    .exclude(REMINDERS_LINK)
    .analyze();
  expect(
    violations.map(({ id, nodes }) => ({ id, at: nodes.map((n) => [n.target, n.html]) })),
  ).toEqual([]);
  // the phone keeps the item in a drawer that is closed, so it may not be on the page
  if ((await page.locator(REMINDERS_LINK).count()) > 0) {
    const link = await new AxeBuilder({ page })
      .withTags(TAGS)
      .include(REMINDERS_LINK)
      .disableRules(['label-content-name-mismatch'])
      .analyze();
    expect(
      link.violations.map(({ id, nodes }) => ({ id, at: nodes.map((n) => [n.target, n.html]) })),
    ).toEqual([]);
  }
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
}

test.describe('reminders', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeEach(async ({ page }) => {
    await signIn(page);
    await clearReminders(page);
  });

  test.afterEach(async ({ page }) => {
    await clearReminders(page);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`creates from the property page, lists, changes the lead time and deletes, in ${colorScheme}`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });

      // --- create, on the property page
      await openProperty(page);
      await page.getByRole('button', { name: 'Criar lembrete' }).click();
      const dialog = page.getByRole('dialog', { name: 'Criar lembrete' });
      await expect(dialog.getByRole('radio')).toHaveCount(2);
      await dialog.getByRole('radio', { name: SECOND_ROUND }).check();
      await dialog.getByRole('button', { name: '1 semana' }).click();
      await expect(dialog.getByRole('textbox', { name: 'Antecedência' })).toHaveValue('7');
      await expect(dialog.getByRole('combobox', { name: 'Unidade' })).toHaveValue('days');
      const sendLine = dialog.getByText(/^Enviaremos em /);
      await expect(sendLine).toContainText('(horário de Brasília)');
      const promised = (await sendLine.innerText())
        .replace(/^Enviaremos em /, '')
        .replace(/\.$/, '');
      await check(page);

      await dialog.getByRole('button', { name: 'Criar lembrete' }).click();

      const toast = page.getByRole('status').filter({ hasText: 'Lembrete criado' });
      await expect(toast).toHaveText(`Lembrete criado: enviaremos em ${promised}.`);
      await expect(dialog).toHaveCount(0);
      // BR-007-16: still "Criar lembrete", the person may add another
      await expect(page.getByRole('button', { name: 'Criar lembrete' })).toBeVisible();
      await check(page);

      // the API holds the date minus seven days, worked out by hand, in Brasília time
      const [created] = await remindersOfAccount(page);
      expect(created).toMatchObject({
        roundLabel: SECOND_ROUND,
        leadMinutes: 7 * 1440,
        state: 'SCHEDULED',
      });
      const dateAt = new Date(created?.dateAt ?? '').getTime();
      expect(new Date(created?.sendAt ?? '').getTime()).toBe(dateAt - 7 * DAY_MS);
      const sendAt = `${brasilia(created?.sendAt ?? '')} (horário de Brasília)`;
      expect(promised).toBe(sendAt);

      // --- list, under "Agendados"
      await page.goto('/reminders');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lembretes');
      await expect(page.getByRole('tab', { name: 'Agendados 1' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await expect(page.getByRole('tab', { name: 'Histórico 0' })).toBeVisible();
      const row = page
        .getByRole('article')
        .filter({ has: page.locator(`a[href="/auction/${CODE}"]`) });
      await expect(row.getByText('Agendado', { exact: true })).toBeVisible();
      await expect(
        row.getByText('Antecedência', { exact: true }).locator('xpath=following-sibling::dd'),
      ).toHaveText('7 dias');
      await expect(
        row.getByText('Envio em', { exact: true }).locator('xpath=following-sibling::dd'),
      ).toHaveText(sendAt);
      await expect(
        row.getByText('Data', { exact: true }).locator('xpath=following-sibling::dd'),
      ).toContainText(`${SECOND_ROUND} — ${brasilia(created?.dateAt ?? '')}`);
      await check(page);

      // --- change the lead time
      await row.getByRole('button', { name: /^Editar antecedência/ }).click();
      const edit = page.getByRole('dialog', { name: 'Alterar antecedência' });
      await expect(edit.getByRole('radio')).toHaveCount(0);
      await edit.getByRole('button', { name: '1 dia' }).click();
      await check(page);
      await edit.getByRole('button', { name: 'Salvar' }).click();
      const changed = page.getByRole('status').filter({ hasText: 'Antecedência alterada' });
      const newSendAt = `${brasilia(new Date(dateAt - DAY_MS).toISOString())} (horário de Brasília)`;
      await expect(changed).toHaveText(`Antecedência alterada: enviaremos em ${newSendAt}.`);
      await expect(
        row.getByText('Antecedência', { exact: true }).locator('xpath=following-sibling::dd'),
      ).toHaveText('1 dia');
      await expect(
        row.getByText('Envio em', { exact: true }).locator('xpath=following-sibling::dd'),
      ).toHaveText(newSendAt);
      await check(page);

      // --- delete, after the confirmation
      await row.getByRole('button', { name: /^Excluir lembrete/ }).click();
      const confirm = page.getByRole('alertdialog', { name: 'Excluir este lembrete?' });
      await expect(confirm).toContainText('Não dá para desfazer.');
      await check(page);
      await confirm.getByRole('button', { name: 'Excluir lembrete' }).click();

      await expect(
        page.getByRole('status').filter({ hasText: 'Lembrete excluído.' }),
      ).toBeVisible();
      await expect(
        page.getByRole('heading', { level: 2, name: 'Você não tem lembretes agendados' }),
      ).toBeVisible();
      await expect(page.getByRole('tab', { name: 'Agendados 0' })).toBeVisible();
      expect(await remindersOfAccount(page)).toEqual([]);
      await check(page);
    });
  }

  test('refuses a send time that has passed before asking the API, and keeps the dialog open', async ({
    page,
  }) => {
    await openProperty(page);
    await page.getByRole('button', { name: 'Criar lembrete' }).click();
    const dialog = page.getByRole('dialog', { name: 'Criar lembrete' });

    // the 1st round is 10 days away: 30 days before it was 20 days ago
    await dialog.getByRole('textbox', { name: 'Antecedência' }).fill('30');
    await expect(dialog.getByRole('alert')).toHaveText(
      'Esse horário já passou. Escolha uma antecedência menor.',
    );
    await expect(dialog.getByRole('button', { name: 'Criar lembrete' })).toBeDisabled();
    await expect(dialog.getByText(/^Enviaremos em /)).toHaveCount(0);
    await check(page);

    await dialog.getByRole('button', { name: '1 dia' }).click();
    await expect(dialog.getByRole('button', { name: 'Criar lembrete' })).toBeEnabled();
    expect(await remindersOfAccount(page)).toEqual([]);
  });

  test('says the same reminder already exists when it is created twice (BR-007-16)', async ({
    page,
  }) => {
    await openProperty(page);
    for (const attempt of [1, 2]) {
      await page.getByRole('button', { name: 'Criar lembrete' }).click();
      const dialog = page.getByRole('dialog', { name: 'Criar lembrete' });
      await dialog.getByRole('button', { name: 'Criar lembrete' }).click();
      if (attempt === 1) {
        await expect(dialog).toHaveCount(0);
      } else {
        await expect(dialog.getByRole('alert')).toHaveText(
          'Você já tem um lembrete igual a este: 1º Leilão, 1 dia antes.',
        );
        await check(page);
      }
    }
    expect(await remindersOfAccount(page)).toHaveLength(1);
  });
});
