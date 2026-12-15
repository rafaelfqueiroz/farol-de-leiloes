// TESTING §6: the notification preferences (SPEC-008 BR-008-02, BR-008-07, BR-008-08), through the
// real screens of the stack: the web app, its BFF, the real API and a throwaway MongoDB. The test
// signs up its OWN account (unconfirmed, which is the state the warning is for), so nothing here
// touches the seeded accounts and the specs do not depend on each other. The e-mails themselves
// are the digests' and the reminders' (they need the workers the stack does not run).
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const PASSWORD = 'Farol-E2E-notificacoes-2026';
const CHANGES = 'Mudanças nos imóveis que você acompanha';

function uniqueEmail(project: string): string {
  const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  return `notificacoes.${project}.${suffix}@farol.test`;
}

async function signUp(page: Page, email: string) {
  await page.goto('/register');
  await page.getByLabel('Nome').fill('Pessoa Teste E2E');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel(/^Senha/).fill(PASSWORD);
  await page.getByLabel('Confirmar senha').fill(PASSWORD);
  // the versions in force are read from the API: the button waits for them
  await expect(page.getByText(/Versões vigentes: termos/)).toBeVisible();
  await page.getByRole('checkbox', { name: /^Li e aceito os Termos de uso/ }).check();
  await page.getByRole('button', { name: 'Criar conta', exact: true }).click();
  await page.waitForURL('**/verify-email');
}

test.describe('notification preferences (BR-008-02)', () => {
  test('a new account sees every notice on, turns one off at once, keeps it after a reload, and the account notices have no switch', async ({
    page,
  }, testInfo) => {
    await signUp(page, uniqueEmail(testInfo.project.name));

    await page.goto('/profile/notifications');
    await expect(page.getByRole('heading', { level: 1, name: 'Notificações' })).toBeVisible();

    // BR-008-04: nothing was chosen yet, so everything optional is on, by e-mail
    const changes = page.getByRole('switch', { name: CHANGES });
    await expect(changes).toBeChecked();
    await expect(
      page.getByRole('switch', { name: 'Novos imóveis nos seus filtros salvos' }),
    ).toBeChecked();
    await expect(page.getByRole('switch', { name: 'Lembretes de data de leilão' })).toBeChecked();
    await expect(page.getByText('Por enquanto os avisos chegam só por e-mail.')).toHaveCount(2);

    // BR-008-07: the account notices are shown and cannot be switched
    const account = page.getByRole('region', { name: 'Avisos da conta' });
    await expect(account.getByText('Sempre enviado')).toHaveCount(3);
    await expect(account.getByRole('switch')).toHaveCount(0);

    // BR-008-08: the e-mail is not confirmed yet, the warning says what that means
    await expect(
      page.getByText(
        'Confirme seu e-mail para receber estes avisos. Os avisos da conta continuam chegando.',
      ),
    ).toBeVisible();
    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(axe.violations.map(({ id }) => id)).toEqual([]);

    // BR-008-02: a switch saves at once
    await changes.click();
    await expect(page.getByText('Preferência salva')).toBeVisible();
    await expect(changes).not.toBeChecked();
    await expect(changes).toBeEnabled();

    // it is recorded: a reload says the same, and the others are untouched
    await page.reload();
    await expect(page.getByRole('switch', { name: CHANGES })).not.toBeChecked();
    await expect(
      page.getByRole('switch', { name: 'Novos imóveis nos seus filtros salvos' }),
    ).toBeChecked();
  });

  test('the reminders page links its "preferências de notificação" here', async ({
    page,
  }, testInfo) => {
    await signUp(page, uniqueEmail(testInfo.project.name));

    await page.goto('/reminders');
    await page.getByRole('link', { name: 'preferências de notificação' }).click();

    await expect(page).toHaveURL(/\/profile\/notifications$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Notificações' })).toBeVisible();
  });

  test('a visitor who opens the page signs in and lands on it', async ({ page }, testInfo) => {
    const email = uniqueEmail(testInfo.project.name);
    await signUp(page, email);
    await page.context().clearCookies();

    await page.goto('/profile/notifications');
    await expect(page).toHaveURL(/\/login\?next=%2Fprofile%2Fnotifications$/);
    await page.getByLabel('E-mail').fill(email);
    await page.getByLabel(/^Senha/).fill(PASSWORD);
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();

    await expect(page).toHaveURL(/\/profile\/notifications$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Notificações' })).toBeVisible();
  });
});
