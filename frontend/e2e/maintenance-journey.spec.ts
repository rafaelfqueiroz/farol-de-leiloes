// SPEC-003 BR-003-03, BR-003-12, BR-003-14, BR-003-23 (#3): a maintenance window an admin
// announces shows in the product, through the real stack: the API, the web app's server and its
// BFF. The window is on every shell page, so this file runs alone (playwright.config.ts).
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { ACCOUNTS } from './support/accounts';
import { NO_REUSE } from './support/api';

const API = `http://localhost:${process.env.E2E_API_PORT ?? '38100'}/api`;
const HOUR = 3_600_000;

async function adminHeaders(request: APIRequestContext) {
  const response = await request.post(`${API}/auth/login`, {
    data: ACCOUNTS.admin,
    headers: NO_REUSE,
  });
  expect(response.status(), 'sign-in of the seeded admin').toBe(200);
  const { accessToken } = (await response.json()) as { accessToken: string };
  // #300: every request sent with these headers leaves no connection behind to reuse
  return { ...NO_REUSE, Authorization: `Bearer ${accessToken}` };
}

async function announce(
  request: APIRequestContext,
  headers: Record<string, string>,
  startsAt: number,
  endsAt: number,
): Promise<string> {
  const response = await request.post(`${API}/maintenance`, {
    headers,
    data: {
      startsAt: new Date(startsAt).toISOString(),
      endsAt: new Date(endsAt).toISOString(),
      message: 'Janela de teste E2E',
    },
  });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

/** 02:00 in Brasília (05:00 UTC), `days` UTC days from today. */
function twoInTheMorning(days: number): number {
  const today = new Date();
  return Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + days, 5);
}

/** `dd/mm/aaaa` of a `twoInTheMorning` instant: at 05:00 UTC, Brasília is on the same day. */
const brasiliaDate = (instant: number) =>
  new Date(instant).toISOString().slice(0, 10).split('-').reverse().join('/');

/** The notice's place: on every shell page, empty while there is nothing to show. */
const notice = (page: Page) => page.locator('#app-content > [data-maintenance-banner]');
/** The hidden announcer beside it: what a screen reader is told (BR-003-14). */
const announcer = (page: Page) => page.locator('#app-content > [role="status"]');

/** The approved frame (#3, DS-30): the notice is as wide as the page under it, edge to edge. */
async function expectPageWidth(page: Page, width: 'app' | 'reading') {
  const content = page.locator(`#app-content [data-page-width="${width}"] > *`).first();
  await expect(content).toBeVisible();
  const edges = async (target: typeof content) => {
    const box = await target.boundingBox();
    return box && { left: Math.round(box.x), width: Math.round(box.width) };
  };
  const expected = await edges(content);
  expect(expected).not.toBeNull();
  await expect.poll(() => edges(notice(page).getByRole('group'))).toEqual(expected);
}

/** TS-23, BR-003-12, BR-003-14: axe in both schemes and no horizontal page scroll. */
async function check(page: Page) {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator('html')).toHaveClass(new RegExp(colorScheme));
    // buttons fade between the schemes: axe would measure colours half way
    await page.waitForFunction(() =>
      document.getAnimations().every((animation) => animation.playState !== 'running'),
    );
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(violations.map(({ id, nodes }) => ({ id, at: nodes.map((n) => n.target) }))).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: 'light' });
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
}

test('an announced maintenance window is shown, closed, reopened and ends', async ({
  page,
  request,
}) => {
  test.setTimeout(150_000);
  const headers = await adminHeaders(request);
  const created: string[] = [];
  try {
    await page.clock.install();
    await page.goto('/plans');
    await expect(page.getByRole('heading', { level: 1, name: 'Planos' })).toBeVisible();
    // both mounted before there is anything to say, and taking no space (BR-003-14)
    await expect(announcer(page)).toHaveCount(1);
    await expect(announcer(page)).toBeEmpty();
    await expect(notice(page)).toBeEmpty();
    expect((await notice(page).boundingBox())?.height).toBe(0);

    // announced while the page is open: the next check, a minute later, inserts it
    const planned = twoInTheMorning(3);
    created.push(await announce(request, headers, planned, planned + 2 * HOUR));
    await page.clock.fastForward('01:01');
    await expect(notice(page)).toContainText('Manutenção programada');
    await expect(notice(page)).toContainText(
      `${brasiliaDate(planned)} das 02:00 às 04:00 (horário de Brasília).`,
    );
    // found while the page was open, so it is said; the notice itself is in no live region
    await expect(announcer(page)).toContainText('Manutenção programada.');
    await expect(announcer(page)).toContainText(brasiliaDate(planned));
    await expect(page.locator('[role="status"] [role="group"]')).toHaveCount(0);

    // and it is part of the first paint of the next load: the server's HTML, which no script has
    // run on, already holds the date as the notice words it (the data handed to the browser holds
    // instants only)
    const html = await (await page.request.get('/plans', { headers: NO_REUSE })).text();
    expect(html).toContain(`>${brasiliaDate(planned)}</time>`);

    // above the page's title
    await page.reload();
    await expect(notice(page)).toContainText('Manutenção programada');
    // it came with the page: nothing to say
    await expect(announcer(page)).toBeEmpty();
    const noticeBox = await notice(page).boundingBox();
    const titleBox = await page.getByRole('heading', { level: 1 }).boundingBox();
    expect(noticeBox && titleBox && noticeBox.y + noticeBox.height <= titleBox.y).toBe(true);
    await check(page);

    await expectPageWidth(page, 'app');
    await page.goto('/termos');
    await expectPageWidth(page, 'reading');
    await page.goto('/plans');
    await expect(notice(page)).toContainText('Manutenção programada');

    const close = page.getByRole('button', { name: 'Fechar aviso de manutenção' });
    const box = await close.boundingBox();
    expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(44);
    await close.click();
    const show = page.getByRole('button', { name: 'Ver aviso' });
    await expect(show).toBeFocused();
    await expect(announcer(page)).toBeEmpty();
    await check(page);

    // closed for the session, also after a new load
    await page.reload();
    await expect(notice(page)).toContainText('Manutenção programada para');
    await expect(announcer(page)).toBeEmpty();
    // and on the 404, which reads on the client: what its first check finds closed is not said
    await page.goto('/pagina-que-nao-existe');
    await expect(show).toBeVisible();
    await expect(announcer(page)).toBeEmpty();
    await page.goto('/plans');
    await show.click();
    await expect(close).toBeFocused();
    await expect(announcer(page)).toBeEmpty();
    await close.click();

    // a new window with less than 48 h notice reopens it, soonest first
    const urgent = twoInTheMorning(1);
    created.push(await announce(request, headers, urgent, urgent + HOUR));
    await page.reload();
    await expect(notice(page)).toContainText('Manutenções previstas');
    const items = notice(page).getByRole('listitem');
    await expect(items).toHaveCount(2);
    await expect(items.first()).toContainText(brasiliaDate(urgent));
    await expect(items.last()).toContainText(brasiliaDate(planned));
    await check(page);

    // pages outside the shell have no notice
    for (const [path, heading] of [
      ['/', 'Encontre o imóvel dos seus sonhos com até 70% de desconto'],
      ['/login', 'Entrar'],
      ['/register', 'Criar conta'],
    ] as const) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
      // a notice mounted there would ask for the windows once on the page
      await page.waitForLoadState('networkidle');
      await expect(page.getByText(/manutenç/i)).toHaveCount(0);
    }

    // under way: a warning that cannot be closed, until it ends
    const start = Date.now() + 3_000;
    const end = start + 25_000;
    await announce(request, headers, start, end); // once started it cannot be removed
    await page.waitForTimeout(Math.max(0, start - Date.now()) + 1_000);
    await page.goto('/pagina-que-nao-existe');
    await expect(notice(page)).toContainText('Manutenção em andamento');
    await expect(notice(page)).toContainText('Previsão de término:');
    await expect(notice(page)).toContainText('Próximas manutenções:');
    await expect(close).toHaveCount(0);
    // the 404 reads on the client, so what its first check finds is said
    await expect(announcer(page)).toContainText('Manutenção em andamento.');
    await expectPageWidth(page, 'reading'); // the 404 page
    await check(page);

    await page.waitForTimeout(Math.max(0, end - Date.now()) + 1_000);
    await page.goto('/plans');
    await expect(notice(page)).toBeVisible();
    await expect(page.getByText('Manutenção em andamento')).toHaveCount(0);

    // cancelled under the visitor's focus: it goes to the page, never to <body> (DS-21)
    await close.focus();
    for (const id of created.splice(0)) {
      const removed = await request.delete(`${API}/maintenance/${id}`, { headers });
      expect(removed.status()).toBe(204);
    }
    await page.clock.fastForward('01:01');
    await expect(notice(page)).toBeEmpty();
    await expect(announcer(page)).toBeEmpty();
    await expect(page.locator('#app-content')).toBeFocused();
  } finally {
    for (const id of created) {
      const removed = await request.delete(`${API}/maintenance/${id}`, { headers });
      expect(removed.status()).toBe(204);
    }
  }
});
