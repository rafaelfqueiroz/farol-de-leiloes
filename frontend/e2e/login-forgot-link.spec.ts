// #199: the sign-in page links to /reset-password ("Esqueci minha senha"), where the SPEC-009
// sign-in frame draws it. axe and the 360 px check of /login are accessibility.spec.ts and
// narrow-viewport.spec.ts (routes.ts); this spec adds the link itself and, when E2E_SCREENSHOT_DIR
// is set, the pictures of the pull request (DS-30).
import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

test('the link opens the reset-password page', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('link', { name: 'Esqueci minha senha' }).click();

  await page.waitForURL('**/reset-password');
  await expect(page.getByRole('heading', { level: 1, name: 'Redefinir Senha' })).toBeVisible();
});

for (const scheme of ['light', 'dark'] as const) {
  test(`the sign-in page with the link, ${scheme}`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/login');
    const link = page.getByRole('link', { name: 'Esqueci minha senha' });
    await expect(link).toBeVisible();
    // the button stays disabled until the first session lookup answers (BR-001-18)
    await expect(page.getByRole('button', { name: 'Entrar', exact: true })).toBeEnabled();

    const dir = process.env.E2E_SCREENSHOT_DIR;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    await page.screenshot({
      path: join(dir, `login.${info.project.name}.${scheme}.png`),
      fullPage: true,
    });
  });
}
