// #199: the sign-in page links to /reset-password ("Esqueci minha senha"), where the SPEC-009
// sign-in frame draws it. axe and the 360 px check of /login are accessibility.spec.ts and
// narrow-viewport.spec.ts (support/routes.ts); this spec adds the link itself and, when
// E2E_SCREENSHOT_DIR is set, the pictures of the pull request (DS-30).
import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

test('the link is 44 px high (DS-16) and opens the reset-password page', async ({ page }) => {
  await page.goto('/login');
  const link = page.getByRole('link', { name: 'Esqueci minha senha' });
  const target = await link.boundingBox();
  expect(target?.height).toBeGreaterThanOrEqual(44);
  // the target starts where the password field ends, so the text stays with its field (frame)
  const field = await page.locator('.MuiInputBase-root').nth(1).boundingBox();
  const fieldBottom = (field?.y ?? Number.NaN) + (field?.height ?? Number.NaN);
  expect(Math.abs((target?.y ?? Number.NaN) - fieldBottom)).toBeLessThanOrEqual(1);
  await link.click();

  await page.waitForURL('**/reset-password');
  await expect(page.getByRole('heading', { level: 1, name: 'Redefinir Senha' })).toBeVisible();
});

test('pictures of the sign-in page, light and dark', async ({ page }, info) => {
  const dir = process.env.E2E_SCREENSHOT_DIR;
  if (!dir) {
    test.skip(true, 'only for the pictures of a pull request (DS-30)');
    return;
  }
  mkdirSync(dir, { recursive: true });
  await page.goto('/login');
  // the button stays disabled until the first session lookup answers (BR-001-18)
  await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeEnabled();
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.screenshot({
      path: join(dir, `login.${info.project.name}.${scheme}.png`),
      fullPage: true,
      // finishes the button's and the scheme switch's fades, which a picture would catch half-way
      animations: 'disabled',
    });
  }
});
