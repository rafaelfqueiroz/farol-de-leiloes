// SPEC-007 journey (TESTING §6): the signed-in favourites list through the real screens of the
// stack (web app, BFF, API and the seeded catalog: backend/scripts/reference-workload,
// FIXTURE_AUCTIONS). An account with an active and an unavailable favourite sees the active card
// first and the "Não estão mais disponíveis" group after it (BR-007-05, DL-007-09), removes one
// card and undoes it (BR-007-03, BR-007-04). TS-23: desktop and the 360 px phone, axe in light and
// dark, no horizontal scroll.
//
// The seeded investor has no favourites; the case saves its own through the BFF, as the app does,
// and removes them at the end. They show as a count in the sidebar, so playwright.config.ts runs
// this file alone, after every other one, so no other case sees that count.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { ACCOUNTS, FIXTURE_AUCTIONS } from './support/accounts';
import { NO_REUSE } from './support/api';

const PAIR = {
  active: FIXTURE_AUCTIONS.RN_NATAL_FGTS_FINANCING,
  unavailable: FIXTURE_AUCTIONS.UNAVAILABLE_30_DAYS,
} as const;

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

async function favorite(page: Page, code: string) {
  const response = await page.request.post('/api/favorites', {
    data: { code },
    headers: { ...NO_REUSE, Origin: origin() },
  });
  expect(response.ok(), `saving ${code} as a favourite`).toBe(true);
}

async function unfavorite(page: Page, code: string) {
  await page.request.delete(`/api/favorites/${code}`, {
    headers: { ...NO_REUSE, Origin: origin() },
  });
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

const card = (page: Page, code: string): Locator =>
  page.getByRole('article').filter({ has: page.locator(`a[href="/auction/${code}"]`) });

const top = async (locator: Locator): Promise<number> => {
  const box = await locator.boundingBox();
  if (!box) throw new Error('not on screen');
  return box.y;
};

test.describe('the favourites list', () => {
  // the cases of one project share its two properties on the one account
  test.describe.configure({ mode: 'serial' });

  test.beforeEach(async ({ page }) => {
    await signIn(page);
    await favorite(page, PAIR.active);
    await favorite(page, PAIR.unavailable);
  });

  test.afterEach(async ({ page }) => {
    await unfavorite(page, PAIR.active);
    await unfavorite(page, PAIR.unavailable);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`puts the unavailable group after the active cards (BR-007-05), in ${colorScheme}`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await page.goto('/favorites');

      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Leilões favoritos');
      const active = card(page, PAIR.active);
      const gone = card(page, PAIR.unavailable);
      const group = page.getByRole('heading', { level: 2, name: /Não estão mais disponíveis/ });
      await expect(active).toBeVisible();
      await expect(group).toBeVisible();
      await expect(gone).toBeVisible();
      await expect(gone.getByText('Não está mais disponível')).toBeVisible();
      await expect(gone.getByText('Último lance mínimo')).toBeVisible();
      await expect(
        gone.getByRole('button', { name: 'Remover dos favoritos', exact: true }),
      ).toBeVisible();
      await expect(active.getByText('Lance mínimo atual')).toBeVisible();

      // the active card first, then the group heading, then the card in it
      expect(await top(active)).toBeLessThan(await top(group));
      expect(await top(group)).toBeLessThan(await top(gone));
      await check(page);
    });

    test(`removes with an undo that brings the card back where it was, in ${colorScheme}`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await page.goto('/favorites');
      const active = card(page, PAIR.active);
      const group = page.getByRole('heading', { level: 2, name: /Não estão mais disponíveis/ });
      await expect(active).toBeVisible();

      const removal = page.waitForResponse(
        (response) =>
          response.request().method() === 'DELETE' && response.url().endsWith(`/${PAIR.active}`),
      );
      await active.getByRole('button', { name: /^Remover dos favoritos: / }).click();
      expect((await removal).ok()).toBe(true);

      await expect(active).toHaveCount(0);
      const toast = page.getByRole('status').filter({ hasText: 'Imóvel removido dos favoritos.' });
      await expect(toast).toBeVisible();
      await check(page);

      const restore = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' && response.url().endsWith('/api/favorites'),
      );
      await toast.getByRole('button', { name: 'Desfazer' }).click();
      expect((await restore).ok()).toBe(true);

      await expect(active).toBeVisible();
      expect(await top(active)).toBeLessThan(await top(group));
      // the server has it again too
      await page.reload();
      await expect(card(page, PAIR.active)).toBeVisible();
      await check(page);
    });

    // #262: the other journeys check the desktop sidebar with a count showing; this one opens the
    // phone's drawer and narrows the desktop to the rail, in a browser that lays them out
    test(`names the counted menu item by what it shows, in the drawer or the rail, in ${colorScheme}`, async ({
      page,
      isMobile,
    }) => {
      await page.emulateMedia({ colorScheme });
      await page.goto('/favorites');
      // the account is shared by the projects, so the number is not fixed
      const counted = page
        .getByRole('navigation', { name: 'Principal' })
        .getByRole('link', { name: /^Favoritos, \d+$/ });
      if (isMobile) {
        await page.getByRole('button', { name: 'Abrir menu' }).click();
      } else {
        await expect(counted).toBeVisible();
        await check(page);
        await page.setViewportSize({ width: 1000, height: 800 });
        await expect(page.getByRole('button', { name: 'Expandir menu' })).toBeVisible();
      }
      await expect(counted).toBeVisible();
      await check(page);
    });
  }

  test('removes an unavailable favourite from its written button', async ({ page }) => {
    await page.goto('/favorites');
    const gone = card(page, PAIR.unavailable);

    await gone.getByRole('button', { name: 'Remover dos favoritos', exact: true }).click();

    await expect(gone).toHaveCount(0);
    await expect(card(page, PAIR.active)).toBeVisible();
  });
});
