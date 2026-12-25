// SPEC-009 BR-009-22 (#201): an admin closes and erases a deactivated account when its holder asked,
// through the real screens of the stack: the web app, its BFF, the real API and a throwaway MongoDB.
// The real API answers every state that can be reached with real data: the deactivated record, the
// empty dialog, the validation errors, the filled dialog and the record after the closure with its
// history entry and toast. Some states cannot be provoked on demand and are answered by an
// intercepted response, as marked: the state conflict, the send failure, the "sending" state (a
// held request), a lost answer and a record that cannot be read; and the subscription warning,
// because the stack seeds no subscription for a new account (the record is read for real and only
// its plan is replaced).
// E2E_SCREENSHOT_DIR, when set, receives the pictures of the pull request (DS-30).
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { ACCOUNTS, type E2eAccount } from './support/accounts';
import { NO_REUSE } from './support/api';

const PASSWORD = 'Farol-E2E-encerra-2026';
const ASKED = 'Titular pediu a exclusão por e-mail ao suporte, do endereço cadastrado.';

function unique(label: string): string {
  return `${label}-${test.info().project.name}-${Date.now()}${Math.floor(Math.random() * 1000)}`;
}

async function post(page: Page, path: string, data: unknown) {
  const baseURL = test.info().project.use.baseURL;
  if (!baseURL) throw new Error('playwright.config.ts must set use.baseURL');
  return page.request.post(path, {
    data,
    headers: { ...NO_REUSE, Origin: new URL(baseURL).origin },
  });
}

async function signIn(page: Page, account: E2eAccount) {
  expect((await post(page, '/api/auth/login', account)).status()).toBe(200);
}

/** Waits until nothing is fading: a dialog or a toast half in is half transparent. */
async function settled(page: Page, spinning = false) {
  await page.waitForFunction((spinnerAllowed) => {
    // the busy button's spinner never stops: that one state is taken with it turning
    if (
      !spinnerAllowed &&
      document.getAnimations().some((animation) => animation.playState === 'running')
    ) {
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
  }, spinning);
}

/** Switches the scheme and waits for the page to have taken it and finished fading into it. */
async function switchScheme(page: Page, scheme: 'light' | 'dark', spinning = false) {
  await page.emulateMedia({ colorScheme: scheme });
  await expect(page.locator('html')).toHaveClass(new RegExp(`\\b${scheme}\\b`));
  await settled(page, spinning);
}

/** The computed colour of a locator's text. */
const colorOf = (of: Locator) => of.evaluate((node) => getComputedStyle(node).color);

/** DS-08: the WCAG contrast of an element's text on its own fill, as the browser computes both. */
const contrastOf = (of: Locator) =>
  of.evaluate((node) => {
    const luminance = (css: string) => {
      const [r, g, b] = (css.match(/[\d.]+/g) ?? []).slice(0, 3).map((value) => {
        const channel = Number(value) / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
    };
    const style = getComputedStyle(node);
    const [dark, light] = [luminance(style.color), luminance(style.backgroundColor)].sort(
      (a, b) => a - b,
    );
    return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
  });

/** One picture per colour scheme, named for the state; a dialog is taken whole, a page full. */
async function shoot(page: Page, name: string, of: 'page' | 'dialog' = 'page', spinning = false) {
  const dir = process.env.E2E_SCREENSHOT_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  const project = test.info().project.name;
  // a pointer left on a button would picture its hover colour
  await page.mouse.move(0, 0);
  for (const scheme of ['light', 'dark'] as const) {
    await switchScheme(page, scheme, spinning);
    const path = join(dir, `${name}.${project}.${scheme}.png`);
    if (of === 'dialog') {
      // the dialog scrolls inside a short window: a tall one shows all of it
      const size = page.viewportSize();
      await page.setViewportSize({ width: size?.width ?? 1280, height: 2600 });
      await page.getByRole('alertdialog').screenshot({ path });
      if (size) await page.setViewportSize(size);
    } else await page.screenshot({ path, fullPage: true });
  }
  await switchScheme(page, 'light', spinning);
}

/** A deactivated account made through the real API; the admin is signed in on `page`. */
async function deactivatedAccount(page: Page, browser: import('@playwright/test').Browser) {
  const name = unique('Pessoa Encerra');
  const email = `${unique('encerra').toLowerCase()}@farol.test`;
  const person = await (await browser.newContext(test.info().project.use)).newPage();
  const registered = await post(person, '/api/auth/register', {
    email,
    password: PASSWORD,
    name,
    acceptTerms: true,
  });
  expect(registered.status()).toBe(201);
  const id = ((await registered.json()) as { user: { _id: string } }).user._id;
  await signIn(page, ACCOUNTS.admin);
  const deactivated = await post(page, `/api/admin/accounts/${id}/deactivate`, {
    reason: 'Suspeita de acesso indevido, teste E2E.',
  });
  expect(deactivated.status()).toBe(200);
  await page.goto(`/admin/accounts/${id}`);
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  return { id, name, email, person };
}

async function openDialog(page: Page, name: string) {
  await page.getByRole('button', { name: 'Encerrar e apagar conta' }).click();
  const dialog = page.getByRole('alertdialog', { name: `Encerrar e apagar a conta de ${name}?` });
  await expect(dialog).toBeVisible();
  return dialog;
}

const UNKNOWN_TITLE = 'Não foi possível confirmar o encerramento';
const UNKNOWN_OUTCOME =
  'Não foi possível confirmar se a conta foi encerrada. Confira o status antes de tentar de novo.';

/** The closed record as after a success: no dialog, no error, and focus at the top of it (DS-21). */
async function expectClosedRecord(page: Page, name: string) {
  await expect(
    page.getByText('Conta encerrada. Os dados serão apagados em até 30 dias.'),
  ).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(
    page.getByText('Conta encerrada por um administrador, a pedido da pessoa'),
  ).toBeVisible();
  await expect(page.getByRole('region', { name: 'Histórico da conta' })).toContainText(ASKED);
  await expect(page.getByText('Não foi possível encerrar a conta')).toHaveCount(0);
  await expect(page.getByText(UNKNOWN_TITLE)).toHaveCount(0);
  await expect(
    // the shell's <main> can take focus as well (the skip link): the record's own wrapper is a div
    page.locator('div[tabindex="-1"]', { has: page.getByRole('heading', { level: 1, name }) }),
  ).toBeFocused();
}

const fillAll = async (dialog: ReturnType<Page['getByRole']>, email: string) => {
  await dialog.getByRole('textbox', { name: 'Como a pessoa pediu (obrigatório)' }).fill(ASKED);
  await dialog
    .getByRole('checkbox', { name: 'Confirmei que o pedido veio do e-mail cadastrado da conta.' })
    .check();
  await dialog
    .getByRole('textbox', { name: 'Digite o e-mail da conta para confirmar' })
    .fill(email);
};

test.describe('BR-009-22: closing a deactivated account on its holder’s request', () => {
  test('real API: the deactivated record, the dialog, its errors, and the closure with its history entry', async ({
    page,
    browser,
  }) => {
    const { id, name, email, person } = await deactivatedAccount(page, browser);
    await expect(page.getByRole('button', { name: 'Reativar conta' })).toBeVisible();
    // on a phone both actions are as wide as the page's cards
    if ((page.viewportSize()?.width ?? 0) < 600) {
      const card = await page.getByRole('region', { name: 'Dados da conta' }).boundingBox();
      for (const action of ['Reativar conta', 'Encerrar e apagar conta']) {
        const box = await page.getByRole('button', { name: action }).boundingBox();
        expect(box?.width, action).toBeCloseTo(card?.width ?? 0, 0);
      }
    }
    await shoot(page, '01-registro-desativada');

    const dialog = await openDialog(page, name);
    await shoot(page, '02-dialogo-vazio', 'dialog');
    // DS-08: the destructive button reads in both schemes, at rest and under the pointer
    const destructive = dialog.getByRole('button', { name: 'Encerrar e apagar conta' });
    for (const scheme of ['light', 'dark'] as const) {
      await switchScheme(page, scheme);
      expect(await contrastOf(destructive), `${scheme}, at rest`).toBeGreaterThanOrEqual(4.5);
      await destructive.hover();
      await settled(page);
      expect(await contrastOf(destructive), `${scheme}, hovered`).toBeGreaterThanOrEqual(4.5);
      await page.mouse.move(0, 0);
    }
    await switchScheme(page, 'light');

    // validation: nothing is sent, the errors sit at the fields
    await dialog.getByRole('textbox', { name: 'Como a pessoa pediu (obrigatório)' }).fill('ok');
    await dialog
      .getByRole('textbox', { name: 'Digite o e-mail da conta para confirmar' })
      .fill('outra.pessoa@farol.test');
    await dialog.getByRole('button', { name: 'Encerrar e apagar conta' }).click();
    await expect(
      dialog.getByText('Informe como o pedido chegou, de 3 a 500 caracteres.'),
    ).toBeVisible();
    await expect(dialog.getByText('Confirme antes de continuar.')).toBeVisible();
    await expect(dialog.getByText('O e-mail digitado não é o desta conta.')).toBeVisible();
    // the unticked box is drawn in the error colour, like the other two fields
    await expect(dialog.getByRole('checkbox').locator('..')).toHaveCSS(
      'color',
      await colorOf(dialog.getByText('Confirme antes de continuar.')),
    );
    await shoot(page, '03-dialogo-erros', 'dialog');

    await fillAll(dialog, email);
    await shoot(page, '04-dialogo-preenchido', 'dialog');
    await dialog.getByRole('button', { name: 'Encerrar e apagar conta' }).click();

    await expect(
      page.getByText('Conta encerrada. Os dados serão apagados em até 30 dias.'),
    ).toBeVisible();
    await expect(
      page.getByText('Conta encerrada por um administrador, a pedido da pessoa'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Encerrar e apagar conta' })).toHaveCount(0);
    const history = page.getByRole('region', { name: 'Histórico da conta' });
    await expect(history.getByText('Encerrada', { exact: true })).toBeVisible();
    await expect(history.getByText(ASKED)).toBeVisible();
    // muted, like the header's e-mail above it
    await expect(
      page.getByText('Conta encerrada: não há o que desativar nem reativar aqui.'),
    ).toHaveCSS('color', await colorOf(page.getByText(email, { exact: true }).first()));
    await shoot(page, '07-encerrada-por-administrador-com-aviso');

    // the account is closed for good: its holder cannot sign in, and the API says closed
    const login = await post(person, '/api/auth/login', { email, password: PASSWORD });
    expect(login.status()).toBe(401);
    const record = await page.request.get(`/api/admin/accounts/${id}`, { headers: NO_REUSE });
    expect(((await record.json()) as { status: string }).status).toBe('closed');
    await person.context().close();
  });

  test('intercepted: the subscription warning (the record is real, only its plan is replaced)', async ({
    page,
    browser,
  }) => {
    const { id, name } = await deactivatedAccount(page, browser);
    await page.route(`**/api/admin/accounts/${id}`, async (route: Route) => {
      const response = await route.fetch();
      const body = (await response.json()) as Record<string, unknown>;
      await route.fulfill({
        response,
        json: { ...body, plan: { code: 'e2e-plano', status: 'ACTIVE' } },
      });
    });
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();

    const dialog = await openDialog(page, name);

    await expect(dialog.getByText('Esta conta tem uma assinatura')).toBeVisible();
    await expect(
      dialog.getByText(
        'Encerrar a conta não cancela a assinatura. Cancele a cobrança antes de continuar, se for o caso.',
      ),
    ).toBeVisible();
    await shoot(page, '09-dialogo-assinatura', 'dialog');
  });

  test('intercepted: sending (a held request), the state conflict and the send failure', async ({
    page,
    browser,
  }) => {
    const { id, name, email } = await deactivatedAccount(page, browser);
    const closeUrl = `**/api/admin/accounts/${id}/close`;
    const dialog = await openDialog(page, name);
    await fillAll(dialog, email);

    // sending: the request is held, nothing reaches the API
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(closeUrl, async (route) => {
      await held;
      await route.fulfill({ status: 409, json: { code: 'ACCOUNT_STATE_CONFLICT', context: {} } });
    });
    await dialog.getByRole('button', { name: 'Encerrar e apagar conta' }).click();
    await expect(dialog.getByRole('button', { name: 'Encerrando…' })).toBeVisible();
    await shoot(page, '05-dialogo-enviando', 'dialog', true);

    // the state conflict (answered by the interception)
    release();
    await expect(dialog.getByText('Não foi possível encerrar a conta')).toBeVisible();
    await expect(
      dialog.getByText(/A conta mudou de estado enquanto você confirmava/),
    ).toBeVisible();
    await shoot(page, '06-recusa-estado-mudou', 'dialog');

    // the send failure (answered by the interception); the text is kept
    await page.unroute(closeUrl);
    await page.route(closeUrl, (route) =>
      route.fulfill({ status: 500, json: { code: 'INTERNAL_ERROR', context: {} } }),
    );
    await dialog.getByRole('button', { name: 'Encerrar e apagar conta' }).click();
    await expect(dialog.getByRole('alert')).toContainText(UNKNOWN_TITLE);
    await expect(dialog.getByRole('alert')).toContainText(UNKNOWN_OUTCOME);
    await expect(
      dialog.getByRole('textbox', { name: 'Como a pessoa pediu (obrigatório)' }),
    ).toHaveValue(ASKED);
    await shoot(page, '08-erro-falha-ao-enviar', 'dialog');
  });

  test('intercepted: the answer to a closure is lost, and the record read again says closed', async ({
    page,
    browser,
  }) => {
    const { id, name, email, person } = await deactivatedAccount(page, browser);
    // the API closes the account for real; a gateway answers the browser instead
    await page.route(`**/api/admin/accounts/${id}/close`, async (route) => {
      await route.fetch();
      await route.fulfill({ status: 504, contentType: 'text/html', body: '<html>Timeout</html>' });
    });
    const dialog = await openDialog(page, name);
    await fillAll(dialog, email);

    await dialog.getByRole('button', { name: 'Encerrar e apagar conta' }).click();

    await expectClosedRecord(page, name);
    await shoot(page, '11-falha-e-conta-encerrada');
    await person.context().close();
  });

  test('intercepted: the answer and the record are both lost, then a retry finds it closed', async ({
    page,
    browser,
  }) => {
    const { id, name, email, person } = await deactivatedAccount(page, browser);
    const closeUrl = `**/api/admin/accounts/${id}/close`;
    const recordUrl = `**/api/admin/accounts/${id}`;
    const dialog = await openDialog(page, name);
    await fillAll(dialog, email);
    // the API closes the account for real; then the network is gone
    await page.route(closeUrl, async (route) => {
      await route.fetch();
      await route.abort('failed');
    });
    await page.route(recordUrl, (route) => route.abort('internetdisconnected'));
    const confirm = dialog.getByRole('button', { name: 'Encerrar e apagar conta' });

    await confirm.click();

    await expect(dialog.getByRole('alert')).toContainText(UNKNOWN_TITLE);
    await expect(dialog.getByRole('alert')).toContainText(UNKNOWN_OUTCOME);
    await expect(page.getByText('Não conseguimos carregar a conta')).toHaveCount(0);
    await expect(
      dialog.getByRole('textbox', { name: 'Como a pessoa pediu (obrigatório)' }),
    ).toHaveValue(ASKED);
    await expect(dialog.getByRole('checkbox')).toBeChecked();
    await expect(
      dialog.getByRole('textbox', { name: 'Digite o e-mail da conta para confirmar' }),
    ).toHaveValue(email);
    expect(await dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);
    await shoot(page, '12-falha-e-registro-ilegivel', 'dialog');

    // the network is back: the real API refuses the retry, and the record says why
    await page.unroute(closeUrl);
    await page.unroute(recordUrl);
    await confirm.click();

    await expectClosedRecord(page, name);
    await person.context().close();
  });

  test('real API: an account closed by its holder shows the holder’s notice (no closure entry)', async ({
    page,
    browser,
  }) => {
    const name = unique('Pessoa Titular');
    const email = `${unique('titular').toLowerCase()}@farol.test`;
    const person = await (await browser.newContext(test.info().project.use)).newPage();
    const registered = await post(person, '/api/auth/register', {
      email,
      password: PASSWORD,
      name,
      acceptTerms: true,
    });
    expect(registered.status()).toBe(201);
    const id = ((await registered.json()) as { user: { _id: string } }).user._id;
    const closed = await post(person, '/api/privacy/delete-account', {
      password: PASSWORD,
      confirm: true,
    });
    expect(closed.status()).toBe(200);
    await signIn(page, ACCOUNTS.admin);

    await page.goto(`/admin/accounts/${id}`);

    await expect(page.getByText('Conta encerrada pelo titular')).toBeVisible();
    await expect(
      page.getByText('Conta encerrada: não há o que desativar nem reativar aqui.'),
    ).toBeVisible();
    await shoot(page, '10-encerrada-pelo-titular');
    await person.context().close();
  });
});
