// SPEC-008 BR-008-12 (frames F5a to F5e with the texts of 24/12, owner-approved on issue #8): one
// click unsubscribe through the real stack (web app, BFF, API). The page changes nothing until its
// button is pressed; the mail program's POST, with no origin and no cookie, acts at once; reminders
// stay scheduled and the list and the preferences say so. The states a real API does not hold still
// (saving, a failure, a refusal for the limit, loading, an error opening) are held or answered by the
// test in the BFF's place. It signs in as its own seeded account, one for each viewport. TS-23:
// desktop and 360 px, axe and no horizontal scroll in every state, light and dark.
//
// E2E_SHOTS_DIR=<dir> also saves a screenshot of each state, in both colour schemes.
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import {
  expect,
  request as apiRequest,
  test,
  type Page,
  type Route,
  type TestInfo,
} from '@playwright/test';
import { ACCOUNTS, FIXTURE_AUCTIONS } from './support/accounts';
import { NO_REUSE } from './support/api';
import { unsubscribeToken } from './support/unsubscribe-link';

const SHOTS = process.env.E2E_SHOTS_DIR;
const CODE = FIXTURE_AUCTIONS.RN_NATAL_FGTS_FINANCING;
const DAY = 1440;
const SWITCH = 'Lembretes de data de leilão';
const OFF_TITLE = 'Os lembretes por e-mail estão desligados';
const ASK_DIGEST = 'Parar de receber o resumo diário?';
const ASK_REMINDER = 'Parar de receber lembretes por e-mail?';
const ALL_PREFERENCES = 'Entrar para ajustar todas as preferências';

type Kind = 'digest' | 'reminder';

function headers(): Record<string, string> {
  const baseURL = test.info().project.use.baseURL;
  if (!baseURL) throw new Error('playwright.config.ts must set use.baseURL');
  // SC-02: the BFF refuses a state-changing request whose Origin is not the site's own
  return { ...NO_REUSE, Origin: new URL(baseURL).origin };
}

const isPhone = (testInfo: TestInfo) => testInfo.project.name.startsWith('phone');

async function signIn(page: Page, testInfo: TestInfo) {
  const account = isPhone(testInfo) ? ACCOUNTS.unsubscribePhone : ACCOUNTS.unsubscribeDesktop;
  const response = await page.request.post('/api/auth/login', {
    data: account,
    headers: headers(),
  });
  expect(response.status()).toBe(200);
}

async function accountId(page: Page): Promise<string> {
  const response = await page.request.get('/api/auth/me', { headers: NO_REUSE });
  expect(response.ok()).toBe(true);
  const { userId } = (await response.json()) as { userId: string };
  expect(userId).toMatch(/^[a-f0-9]{24}$/);
  return userId;
}

async function savePreference(page: Page, eventType: string, enabled: boolean) {
  const response = await page.request.put('/api/notifications/preferences', {
    data: { preferences: [{ eventType, channel: 'EMAIL', enabled }] },
    headers: headers(),
  });
  expect(response.status()).toBe(200);
}

interface ReminderBody {
  _id: string;
  state: string;
}

async function scheduled(page: Page): Promise<ReminderBody[]> {
  const response = await page.request.get('/api/reminders?page=1&pageSize=100', {
    headers: NO_REUSE,
  });
  expect(response.ok()).toBe(true);
  const { items } = (await response.json()) as { items: ReminderBody[] };
  return items.filter((reminder) => reminder.state === 'SCHEDULED');
}

async function createReminder(page: Page, roundLabel: string, leadMinutes: number, note?: string) {
  const response = await page.request.post('/api/reminders', {
    data: { auctionCode: CODE, roundLabel, leadMinutes, ...(note ? { description: note } : {}) },
    headers: headers(),
  });
  expect(response.status()).toBe(201);
}

/** The account as each test starts: every optional e-mail on, nothing scheduled. */
async function reset(page: Page) {
  for (const event of [
    'SAVED_FILTER_NEW_PROPERTIES',
    'FOLLOWED_PROPERTY_CHANGE',
    'PROPERTY_DATE_REMINDER',
  ]) {
    await savePreference(page, event, true);
  }
  for (const reminder of await scheduled(page)) {
    await page.request.delete(`/api/reminders/${reminder._id}`, { headers: headers() });
  }
}

async function preference(page: Page, eventType: string): Promise<boolean | undefined> {
  const response = await page.request.get('/api/notifications/preferences', { headers: NO_REUSE });
  const body = (await response.json()) as {
    preferences: { eventType: string; channels: { enabled: boolean }[] }[];
  };
  return body.preferences.find((item) => item.eventType === eventType)?.channels[0]?.enabled;
}

/** The mail program's one-click (RFC 8058): a form post with no Origin and no cookie. */
async function mailProgramPosts(testInfo: TestInfo, token: string) {
  const mail = await apiRequest.newContext({ baseURL: testInfo.project.use.baseURL });
  const response = await mail.post(`/api/unsubscribe/${token}`, {
    form: { 'List-Unsubscribe': 'One-Click' },
    headers: NO_REUSE,
  });
  const answer = { status: response.status(), body: await response.text() };
  await mail.dispose();
  return answer;
}

/**
 * The state on screen, in light and in dark: axe (WCAG 2.1 AA), no sideways scroll, and a picture
 * of the window when asked.
 */
async function state(page: Page, testInfo: TestInfo, name: string) {
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await expect(page.locator('html')).toHaveClass(new RegExp(`\\b${scheme}\\b`));
    // transitions end; a spinner or a skeleton never does
    await page.waitForFunction(() =>
      document
        .getAnimations()
        .every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity),
    );
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      // the sidebar's count names itself by aria-label (issue #262)
      .exclude('nav[aria-label="Principal"] a[href="/reminders"]')
      // a busy button's spinner is not this state's
      .exclude('[role="progressbar"]')
      .analyze();
    expect(
      violations.map(({ id, nodes }) => ({ id, at: nodes.map((node) => node.target) })),
      `${name} (${scheme})`,
    ).toEqual([]);
    const { scrollWidth, innerWidth } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(scrollWidth, `${name}: sideways scroll`).toBeLessThanOrEqual(innerWidth);
    if (!SHOTS) continue;
    const viewport = isPhone(testInfo) ? 'celular' : 'desktop';
    const file = `${name}-${viewport}-${scheme === 'light' ? 'claro' : 'escuro'}.png`;
    await page.screenshot({ path: join(SHOTS, file), animations: 'disabled' });
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

/** For the pictures only: a window as tall as the frame's own board (without its label bar). */
async function boardHeight(page: Page, testInfo: TestInfo, phone: number, desktop = 772) {
  if (!SHOTS) return;
  await page.setViewportSize(
    isPhone(testInfo) ? { width: 360, height: phone } : { width: 1280, height: desktop },
  );
}

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });

/** The page of a link, as a person who is not signed in opens it from an e-mail. */
async function openLink(page: Page, token: string) {
  await page.context().clearCookies();
  // a new address, not only a new fragment, so the page starts from nothing
  await page.goto('about:blank');
  await page.goto(`/avisos/cancelar#${token}`);
}

/** Holds the next request of the page's `action` until the test answers it through `request`. */
async function hold(page: Page, action: string) {
  let take: (route: Route) => void = () => undefined;
  const request = new Promise<Route>((resolve) => (take = resolve));
  await page.route(`**/api/unsubscribe/${action}`, (route) => take(route), { times: 1 });
  return { request };
}

async function answerOnce(page: Page, action: string, status: number, code: string) {
  await page.route(
    `**/api/unsubscribe/${action}`,
    (route) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify({ code, context: {} }),
      }),
    { times: 1 },
  );
}

test.describe('one-click unsubscribe (BR-008-12)', () => {
  test.describe.configure({ mode: 'serial' });

  let tokens: Record<Kind, string>;

  test.beforeEach(async ({ page }, testInfo) => {
    await signIn(page, testInfo);
    await reset(page);
    const id = await accountId(page);
    tokens = { digest: unsubscribeToken(id, 'digest'), reminder: unsubscribeToken(id, 'reminder') };
  });

  test('the digest: nothing until the button, then off, given back, and already off', async ({
    page,
  }, testInfo) => {
    // SC-15, DS: the page asks nothing of another site, and sends no referrer
    const elsewhere: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.protocol.startsWith('http') && url.hostname !== 'localhost') elsewhere.push(url.host);
    });
    await boardHeight(page, testInfo, 827);

    // --- loading, held
    const status = await hold(page, 'status');
    await openLink(page, tokens.digest);
    const held = await status.request;
    await expect(heading(page, 'Carregando…')).toBeAttached();
    await state(page, testInfo, 'f5d-06-carregando');
    await held.continue();

    // --- F5a: nothing has changed
    await expect(heading(page, ASK_DIGEST)).toBeVisible();
    await expect(page.getByRole('link', { name: ALL_PREFERENCES })).toHaveAttribute(
      'href',
      '/profile/notifications',
    );
    await state(page, testInfo, 'f5a-resumo');

    // --- F5d 1: turning off, held
    const confirm = await hold(page, 'confirm');
    await page.getByRole('button', { name: 'Parar de receber o resumo' }).click();
    const saving = await confirm.request;
    await expect(page.getByRole('button', { name: 'Desligando…' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    await state(page, testInfo, 'f5d-01-desligando');
    // --- F5d 2: it failed, nothing changed
    await saving.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'INTERNAL_ERROR', context: {} }),
    });
    await expect(page.getByRole('alert').filter({ hasText: 'Não foi possível' })).toHaveText(
      'Não foi possível salvar. Tente de novo.',
    );
    await state(page, testInfo, 'f5d-02-falhou');
    await answerOnce(page, 'confirm', 429, 'TOO_MANY_REQUESTS');
    await page.getByRole('button', { name: 'Parar de receber o resumo' }).click();
    await expect(page.getByText('Muitas solicitações em pouco tempo.')).toBeVisible();
    await state(page, testInfo, 'f5d-02-limite');

    // --- F5d 3: off, through the real API
    await page.getByRole('button', { name: 'Parar de receber o resumo' }).click();
    await expect(heading(page, 'Resumo diário desligado')).toBeFocused();
    await state(page, testInfo, 'f5d-03-desligado');

    // --- undo held: the busy button
    const undo = await hold(page, 'undo');
    await page.getByRole('button', { name: 'Voltar a receber o resumo' }).click();
    const restoring = await undo.request;
    await expect(page.getByRole('button', { name: 'Ligando…' })).toBeVisible();
    await state(page, testInfo, 'f5d-03-ligando');
    await restoring.continue();

    // --- F5d 4
    await expect(heading(page, 'Resumo diário ligado de novo')).toBeFocused();
    await state(page, testInfo, 'f5d-04-ligado-de-novo');
    await signIn(page, testInfo);
    expect(await preference(page, 'SAVED_FILTER_NEW_PROPERTIES')).toBe(true);
    expect(await preference(page, 'FOLLOWED_PROPERTY_CHANGE')).toBe(true);

    // --- the mail program's button acted; the link in the same e-mail can still undo it (BR-008-37)
    expect(await mailProgramPosts(testInfo, tokens.digest)).toEqual({ status: 200, body: '' });
    expect(await preference(page, 'SAVED_FILTER_NEW_PROPERTIES')).toBe(false);
    expect(await preference(page, 'PROPERTY_DATE_REMINDER')).toBe(true);
    const id = await accountId(page);
    await openLink(page, tokens.digest);
    await expect(heading(page, 'Resumo diário desligado')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Voltar a receber o resumo' })).toBeVisible();
    await state(page, testInfo, 'f5d-05-reaberto-com-desfazer');
    // opening it changed nothing
    await signIn(page, testInfo);
    expect(await preference(page, 'SAVED_FILTER_NEW_PROPERTIES')).toBe(false);

    // --- F5d 5: a link with nothing of its own to give back, here another e-mail's
    await openLink(page, unsubscribeToken(id, 'digest'));
    await expect(heading(page, 'O resumo diário já está desligado')).toBeVisible();
    await expect(page.getByRole('button', { name: /Voltar a receber/ })).toHaveCount(0);
    await state(page, testInfo, 'f5d-05-ja-desligado');

    expect(elsewhere).toEqual([]);
  });

  test('reminders: the click keeps them scheduled, and the list and preferences say so', async ({
    page,
  }, testInfo) => {
    await createReminder(page, '1º Leilão', DAY);
    await createReminder(page, '2º Leilão', DAY);
    await createReminder(page, '2º Leilão', 7 * DAY, 'visitar o imóvel antes');

    // --- F5b, F5c
    await boardHeight(page, testInfo, 843);
    await openLink(page, tokens.reminder);
    await expect(heading(page, ASK_REMINDER)).toBeVisible();
    // board F5b: the note stands on `info-soft`, in a real browser's cascade
    await expect(page.getByRole('note')).toHaveCSS('background-color', 'rgb(232, 240, 250)');
    await state(page, testInfo, 'f5b-lembretes');
    await boardHeight(page, testInfo, 752);
    await page.getByRole('button', { name: 'Parar de receber lembretes' }).click();
    await expect(heading(page, 'Lembretes por e-mail desligados')).toBeFocused();
    await state(page, testInfo, 'f5c-desligado');

    // --- F5e: the three are still scheduled
    await signIn(page, testInfo);
    expect(await scheduled(page)).toHaveLength(3);
    await boardHeight(page, testInfo, 900, 900);
    await page.goto('/reminders');
    const warning = page.getByRole('status').filter({ hasText: OFF_TITLE });
    await expect(warning).toContainText(
      '3 lembretes agendados serão cancelados na hora do envio, se você não ligar os lembretes antes.',
    );
    await state(page, testInfo, 'f5e-lista');
    await openPreferencesWithNote(
      page,
      '3 lembretes agendados serão cancelados na hora do envio, se você não ligar os lembretes antes.',
    );
    await state(page, testInfo, 'f5e-preferencias');

    // --- F5d 10: another e-mail's link has nothing of its own to give back
    await signIn(page, testInfo);
    const id = await accountId(page);
    await boardHeight(page, testInfo, 752);
    await openLink(page, unsubscribeToken(id, 'reminder'));
    await expect(heading(page, 'Os lembretes por e-mail já estão desligados')).toBeVisible();
    await state(page, testInfo, 'f5d-10-lembretes-ja-desligados');

    // --- F5d 9: the link that turned them off, reopened, gives them back, and they are all there
    await openLink(page, tokens.reminder);
    await expect(heading(page, 'Lembretes por e-mail desligados')).toBeVisible();
    await state(page, testInfo, 'f5c-reaberto-com-desfazer');
    await page.getByRole('button', { name: 'Voltar a receber lembretes' }).click();
    await expect(heading(page, 'Lembretes por e-mail ligados de novo')).toBeFocused();
    await state(page, testInfo, 'f5d-09-lembretes-ligados');
    await signIn(page, testInfo);
    expect(await preference(page, 'PROPERTY_DATE_REMINDER')).toBe(true);
    expect(await scheduled(page)).toHaveLength(3);
  });

  test('F5e: one reminder in the singular, and turning the e-mails on from the list', async ({
    page,
  }, testInfo) => {
    await createReminder(page, '1º Leilão', DAY);
    expect(await mailProgramPosts(testInfo, tokens.reminder)).toEqual({ status: 200, body: '' });

    await boardHeight(page, testInfo, 900, 900);
    await page.goto('/reminders');
    const warning = page.getByRole('status').filter({ hasText: OFF_TITLE });
    await expect(warning).toContainText(
      '1 lembrete agendado será cancelado na hora do envio, se você não ligar os lembretes antes.',
    );
    await state(page, testInfo, 'f5e-um-lembrete');

    await warning.getByRole('button', { name: 'Ligar lembretes por e-mail' }).click();
    await expect(warning).toHaveCount(0);
    await expect(heading(page, 'Lembretes')).toBeFocused();
    expect(await preference(page, 'PROPERTY_DATE_REMINDER')).toBe(true);
    expect(await scheduled(page)).toHaveLength(1);
  });

  test('a link that is not good, an error opening, and the address itself', async ({
    page,
  }, testInfo) => {
    await boardHeight(page, testInfo, 752);

    // --- F5d 7
    await openLink(page, 'not-a-real-link');
    await expect(heading(page, 'Link inválido ou expirado')).toBeVisible();
    await state(page, testInfo, 'f5d-07-link-invalido');

    // --- F5d 8
    await answerOnce(page, 'status', 502, 'BACKEND_UNAVAILABLE');
    await openLink(page, tokens.digest);
    await expect(heading(page, 'Não foi possível abrir esta página')).toBeVisible();
    await state(page, testInfo, 'f5d-08-erro-ao-abrir');
    await page.getByRole('button', { name: 'Tentar novamente' }).click();
    await expect(heading(page, ASK_DIGEST)).toBeVisible();

    // choice 13 A: opening the address of the header changes nothing and shows the page
    const opened = await page.goto(`/api/unsubscribe/${tokens.digest}`);
    expect(new URL(page.url()).pathname).toBe('/avisos/cancelar');
    expect(opened?.headers()['referrer-policy']).toBe('no-referrer');
    expect(opened?.headers()['x-robots-tag']).toBe('noindex, nofollow');
    await expect(heading(page, ASK_DIGEST)).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    await signIn(page, testInfo);
    expect(await preference(page, 'SAVED_FILTER_NEW_PROPERTIES')).toBe(true);
  });
});

async function openPreferencesWithNote(page: Page, note: string) {
  await page.goto('/profile/notifications');
  const toggle = page.getByRole('switch', { name: SWITCH });
  await expect(toggle).not.toBeChecked();
  await expect(page.getByText(note)).toBeVisible();
  await page.getByText(note).scrollIntoViewIfNeeded();
}
