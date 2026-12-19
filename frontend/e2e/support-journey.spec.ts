// SPEC-009 (support and account administration), through the real screens of the stack: the web
// app, its BFF, the real API and a throwaway MongoDB; mails are recorded in memory (compose.e2e.yml:
// SUPPORT_EMAIL is suporte@farol.test). Each test makes its own request or account, so the tests
// do not depend on each other; the seeded accounts are only signed in.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { ACCOUNTS, type E2eAccount } from './support/accounts';
import { NO_REUSE } from './support/api';

const SUPPORT_ADDRESS = 'suporte@farol.test';
const PASSWORD = 'Farol-E2E-suporte-2026';
const PROTOCOL = /FL-\d{4}-\d{6}/;

function unique(label: string): string {
  return `${label}-${test.info().project.name}-${Date.now()}${Math.floor(Math.random() * 1000)}`;
}

/** A same-site browser request (SC-02): the BFF refuses any other origin. */
async function post(page: Page, path: string, data: unknown) {
  const baseURL = test.info().project.use.baseURL;
  if (!baseURL) throw new Error('playwright.config.ts must set use.baseURL');
  return page.request.post(path, {
    data,
    headers: { ...NO_REUSE, Origin: new URL(baseURL).origin },
  });
}

async function signIn(page: Page, account: E2eAccount) {
  const response = await post(page, '/api/auth/login', account);
  expect(response.status()).toBe(200);
}

/** A second browser, with the project's own viewport. */
async function anotherBrowser(browser: Browser): Promise<Page> {
  const context = await browser.newContext(test.info().project.use);
  return context.newPage();
}

/**
 * Waits until nothing is fading: a dialog or a toast that is half in is half transparent, and axe
 * would measure those colours.
 */
async function settled(page: Page) {
  await page.waitForFunction(() => {
    if (document.getAnimations().some((animation) => animation.playState === 'running')) {
      return false;
    }
    const layers = document.querySelectorAll(
      '[role="alertdialog"], .MuiSnackbar-root .MuiAlert-root',
    );
    return [...layers].every((layer) => {
      for (let node: Element | null = layer; node; node = node.parentElement) {
        if (getComputedStyle(node).opacity !== '1') return false;
      }
      return true;
    });
  });
}

/** TS-23, BR-003-12, BR-003-14: axe (WCAG 2.1 AA) and no horizontal page scroll, where we are. */
async function check(page: Page, include?: string) {
  await settled(page);
  const axe = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']);
  if (include) axe.include(include);
  const { violations } = await axe.analyze();
  expect(violations.map(({ id, nodes }) => ({ id, at: nodes.map((n) => n.target) }))).toEqual([]);
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
}

/** A request of the seeded investor, made through the BFF; returns its protocol. */
async function openRequest(page: Page, subject: string, message: string): Promise<string> {
  const response = await post(page, '/api/support', { subject, message, allowDataAccess: true });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { protocol: string }).protocol;
}

test.describe('BR-009-01..BR-009-03: the public support page', () => {
  test('opens from the footer with no login, with the questions and the address of the API', async ({
    page,
  }) => {
    await page.goto('/plans');
    await page.getByRole('contentinfo').getByRole('link', { name: 'Suporte' }).click();

    await expect(page).toHaveURL(/\/support$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Suporte' })).toBeVisible();
    await expect(page.getByRole('link', { name: SUPPORT_ADDRESS })).toBeVisible();
    await page.getByRole('button', { name: 'Como exerço meus direitos de privacidade?' }).click();
    await expect(page.getByRole('link', { name: 'Privacidade e dados' })).toBeVisible();
    const card = page.getByRole('region', { name: 'Abrir uma solicitação' });
    await expect(card.getByRole('link', { name: 'Entrar' })).toBeVisible();
    await expect(page.getByRole('textbox')).toHaveCount(0);
    await check(page);
  });
});

test.describe('BR-009-04..BR-009-09: a support request', () => {
  test('is sent with its protocol, listed, and its permission withdrawn', async ({ page }) => {
    const subject = unique('Assunto ficticio');
    await signIn(page, ACCOUNTS.investor);
    await page.goto('/support');

    await page.getByRole('button', { name: 'Enviar solicitação' }).click();
    await expect(page.getByText('Corrija os campos marcados para enviar.')).toBeVisible();
    await page.getByRole('textbox', { name: 'Assunto' }).fill(subject);
    await page.getByRole('textbox', { name: 'Mensagem' }).fill('Mensagem ficticia de teste E2E.');
    const consent = page.getByRole('checkbox', {
      name: 'Permitir que a equipe de suporte veja meus dados no produto',
    });
    await expect(consent).not.toBeChecked();
    await consent.check();
    await check(page);
    await page.getByRole('button', { name: 'Enviar solicitação' }).click();

    const sent = page.getByRole('region', { name: 'Solicitação enviada' });
    await expect(sent.getByText(PROTOCOL)).toBeVisible();
    const protocol = (await sent.getByText(PROTOCOL).textContent()) ?? '';
    await check(page);

    await sent.getByRole('link', { name: 'Ver minhas solicitações' }).click();
    const mine = page.getByRole('region', { name: 'Minhas solicitações' });
    const withdraw = mine.getByRole('button', {
      name: `Retirar permissão da solicitação ${protocol}`,
    });
    await expect(withdraw).toBeVisible();
    await withdraw.click();
    const dialog = page.getByRole('alertdialog', {
      name: 'Retirar a permissão de acesso aos seus dados?',
    });
    await expect(dialog).toBeVisible();
    await check(page, '[role="alertdialog"]');
    await dialog.getByRole('button', { name: 'Retirar permissão' }).click();

    await expect(
      page.getByText('Permissão retirada. A equipe não tem mais acesso aos seus dados.'),
    ).toBeVisible();
    await expect(withdraw).toHaveCount(0);
    // the row (desktop) or the card (phone) of this protocol
    const entry = mine
      .getByRole('row')
      .or(mine.getByRole('listitem'))
      .filter({ hasText: protocol });
    await expect(entry).toContainText('Retirado');
    await check(page);
  });
});

test.describe('BR-009-10..BR-009-12: the admin answers a request', () => {
  test('reads it as text, opens the access and closes it', async ({ page, browser }) => {
    const subject = unique('Cobranca ficticia');
    const message = 'Mensagem ficticia.\n<b>teste</b><script>window.__injected = true</script>';
    const requester = await anotherBrowser(browser);
    await signIn(requester, ACCOUNTS.investor);
    const protocol = await openRequest(requester, subject, message);
    await requester.context().close();

    await signIn(page, ACCOUNTS.admin);
    await page.goto('/admin/support');
    await page.getByRole('link', { name: protocol }).click();
    await expect(page.getByRole('heading', { level: 1, name: protocol })).toBeVisible();

    // BR-009-11: exactly as written, nothing interpreted
    await expect(page.getByText('<b>teste</b><script>', { exact: false })).toBeVisible();
    expect(await page.evaluate(() => Reflect.get(window, '__injected'))).toBeUndefined();
    await check(page);

    await page.getByRole('button', { name: 'Abrir acesso aos dados' }).click();
    const opening = page.getByRole('alertdialog');
    await check(page, '[role="alertdialog"]');
    await opening.getByRole('button', { name: 'Abrir acesso' }).click();
    await expect(page.getByText('Acesso aberto por você')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Abrir acesso aos dados' })).toBeDisabled();

    await page.getByRole('button', { name: 'Encerrar solicitação' }).click();
    const closing = page.getByRole('alertdialog', { name: `Encerrar a solicitação ${protocol}?` });
    await closing.getByRole('button', { name: 'Encerrar solicitação' }).click();

    await expect(page.getByText('Solicitação encerrada', { exact: true })).toBeVisible();
    await expect(
      page.getByText('Esta solicitação já foi encerrada e não pode ser reaberta.'),
    ).toBeVisible();
    await check(page);
  });
});

test.describe('BR-009-13..BR-009-20: deactivating an account', () => {
  test('the admin finds and deactivates it; its session and sign-in say so; it is reactivated', async ({
    page,
    browser,
  }) => {
    const name = unique('Pessoa Suporte');
    const email = `${unique('conta').toLowerCase()}@farol.test`;
    const person = await anotherBrowser(browser);
    const registered = await post(person, '/api/auth/register', {
      email,
      password: PASSWORD,
      name,
      acceptTerms: true,
    });
    expect(registered.status()).toBe(201);
    await person.goto('/profile');
    await expect(person.getByRole('heading', { level: 1, name: 'Meu perfil' })).toBeVisible();

    await signIn(page, ACCOUNTS.admin);
    await page.goto('/admin/accounts');
    await page.getByRole('textbox', { name: 'Buscar por nome ou e-mail' }).fill(email);
    await page.getByRole('button', { name: 'Buscar' }).click();
    await expect(page.getByText('1 de 1 conta')).toBeVisible();
    // SC-15: the terms are not in the page address
    expect(page.url()).not.toContain('conta-');
    await check(page);
    await page.getByRole('link', { name: `Abrir conta de ${name}` }).click();
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await expect(page.getByText('Dados dos clientes nunca aparecem aqui.')).toBeVisible();
    await check(page);

    await page.getByRole('button', { name: 'Desativar conta' }).click();
    const dialog = page.getByRole('alertdialog', { name: `Desativar a conta de ${name}?` });
    await dialog
      .getByRole('textbox', { name: 'Motivo (obrigatório)' })
      .fill('Motivo de teste E2E.');
    await check(page, '[role="alertdialog"]');
    await dialog.getByRole('button', { name: 'Desativar conta' }).click();
    await expect(page.getByText('Conta desativada. O histórico foi atualizado.')).toBeVisible();
    await expect(page.getByText('Motivo de teste E2E.')).toBeVisible();
    await check(page);

    // BR-009-20: the open session is refused and the sign-in page says why
    await person.reload();
    await expect(person).toHaveURL(/\/login\?error=ACCOUNT_DEACTIVATED$/);
    const notice = person.getByRole('alert').filter({ hasText: 'Sua conta está desativada' });
    await expect(notice).toBeVisible();
    await expect(notice.getByRole('link', { name: SUPPORT_ADDRESS })).toBeVisible();
    expect((await person.request.get('/api/auth/me', { headers: NO_REUSE })).status()).toBe(401);

    // BR-009-20: and after the right password, from a clean sign-in page
    await person.goto('/login');
    await person.getByLabel('E-mail').fill(email);
    await person.getByLabel(/^Senha/).fill(PASSWORD);
    await person.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(notice).toBeVisible();
    await expect(person.getByLabel('E-mail')).toHaveValue(email);
    await expect(person.getByLabel(/^Senha/)).toHaveValue('');
    await check(person);

    // BR-009-17: reactivated, the account signs in again
    await page.getByRole('button', { name: 'Reativar conta' }).click();
    const reactivation = page.getByRole('alertdialog', { name: `Reativar a conta de ${name}?` });
    await expect(reactivation).toBeVisible();
    await check(page, '[role="alertdialog"]');
    await reactivation.getByRole('button', { name: 'Reativar conta' }).click();
    await expect(page.getByText('Conta reativada. O histórico foi atualizado.')).toBeVisible();
    await signIn(person, { email, password: PASSWORD });
    await person.context().close();

    // the way back shows the search again, from memory
    await page.getByRole('link', { name: 'Voltar para a busca' }).click();
    await expect(page.getByRole('textbox', { name: 'Buscar por nome ou e-mail' })).toHaveValue(
      email,
    );
  });
});
