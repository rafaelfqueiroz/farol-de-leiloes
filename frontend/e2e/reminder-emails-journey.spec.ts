// SPEC-008 BR-008-06 (frames F4a to F4d, owner-approved on issue #8): reminder e-mails turned off,
// through the real screens of the stack (web app, BFF, API, seeded catalogue). Turning them off asks
// with the count and cancels the scheduled reminders, the list says why, and the reminder form asks to
// turn them on before it creates one. The states a real API does not hold still (counting,
// cancelling, a failure, turning on) are held or answered by the test in the BFF's place; so is the
// frame's own reminder list. It signs in as its own seeded account, one for each viewport, so no
// other spec sees its reminders or its preference. TS-23: desktop and 360 px, axe and no horizontal
// scroll in every state, light and dark.
//
// E2E_SHOTS_DIR=<dir> also saves a screenshot of each state, in both colour schemes.
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page, type Route, type TestInfo } from '@playwright/test';
import { ACCOUNTS, FIXTURE_AUCTIONS } from './support/accounts';
import { NO_REUSE } from './support/api';

const SHOTS = process.env.E2E_SHOTS_DIR;
// two rounds, 10 and 25 days after the seed's reference day, both at 10h00 in Brasília
const CODE = FIXTURE_AUCTIONS.RN_NATAL_FGTS_FINANCING;
const PREFERENCES = '**/api/notifications/preferences';
const COUNT = '**/api/reminders/scheduled/count';
const DAY = 1440;
const SWITCH = 'Lembretes de data de leilão';
const TITLE = 'Desligar os lembretes por e-mail?';
const OFF_TITLE = 'Os lembretes por e-mail estão desligados';
const REASON = 'Lembretes por e-mail desligados nas preferências';
const FAILED = 'Não foi possível salvar. Tente de novo.';
const TOO_MANY = 'Você alterou as preferências muitas vezes. Tente de novo em instantes.';
const DAILY_LIMIT =
  'Você atingiu o limite de lembretes criados em 24 horas. Tente novamente mais tarde.';

interface ReminderBody {
  _id: string;
  state: string;
  cancelReason: string | null;
}

function headers(): Record<string, string> {
  const baseURL = test.info().project.use.baseURL;
  if (!baseURL) throw new Error('playwright.config.ts must set use.baseURL');
  // SC-02: the BFF refuses a state-changing request whose Origin is not the site's own
  return { ...NO_REUSE, Origin: new URL(baseURL).origin };
}

async function signIn(page: Page, testInfo: TestInfo) {
  const account = testInfo.project.name.startsWith('phone')
    ? ACCOUNTS.reminderEmailsPhone
    : ACCOUNTS.reminderEmailsDesktop;
  const response = await page.request.post('/api/auth/login', {
    data: account,
    headers: headers(),
  });
  expect(response.status()).toBe(200);
}

async function reminders(page: Page): Promise<ReminderBody[]> {
  const response = await page.request.get('/api/reminders?page=1&pageSize=100', {
    headers: NO_REUSE,
  });
  expect(response.ok()).toBe(true);
  return ((await response.json()) as { items: ReminderBody[] }).items;
}

const scheduled = async (page: Page) =>
  (await reminders(page)).filter((reminder) => reminder.state === 'SCHEDULED');

async function savePreference(page: Page, eventType: string, enabled: boolean) {
  const response = await page.request.put('/api/notifications/preferences', {
    data: { preferences: [{ eventType, channel: 'EMAIL', enabled }] },
    headers: headers(),
  });
  expect(response.status()).toBe(200);
}

async function createReminder(page: Page, roundLabel: string, leadMinutes: number, note?: string) {
  const response = await page.request.post('/api/reminders', {
    data: { auctionCode: CODE, roundLabel, leadMinutes, ...(note ? { description: note } : {}) },
    headers: headers(),
  });
  expect(response.status()).toBe(201);
}

/** The account as each test starts: e-mails on, nothing scheduled. */
async function reset(page: Page) {
  await savePreference(page, 'PROPERTY_DATE_REMINDER', true);
  for (const reminder of await scheduled(page)) {
    await page.request.delete(`/api/reminders/${reminder._id}`, { headers: headers() });
  }
}

const viewportName = (testInfo: TestInfo) =>
  testInfo.project.name.startsWith('phone') ? 'celular' : 'desktop';

/** Transitions end; a spinner or a skeleton never does. */
const settled = (page: Page) =>
  page.waitForFunction(() =>
    document
      .getAnimations()
      .every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity),
  );

/** For the pictures only: the window as it is, at the viewport's own height. */
async function windowShot(page: Page, testInfo: TestInfo, name: string) {
  if (!SHOTS) return;
  await settled(page);
  const file = `janela-real-${name}-${viewportName(testInfo)}.png`;
  await page.screenshot({ path: join(SHOTS, file), animations: 'disabled' });
}

/** Where a person is when they press the form's action: at its end. Says how far that is. */
async function toEnd(dialog: Locator): Promise<number> {
  return dialog.evaluate((paper) => {
    paper.scrollTop = paper.scrollHeight;
    return paper.scrollTop;
  });
}

/** The whole of `message` is in what the person sees of the dialog. */
async function expectInDialogView(page: Page, dialog: Locator, message: Locator) {
  // clipped by the dialog's own scroll or by the window, this is under 1
  await expect(message).toBeInViewport({ ratio: 1 });
  const box = await message.boundingBox();
  const area = await dialog.boundingBox();
  const height = page.viewportSize()?.height;
  if (!box || !area || !height) throw new Error('the message and the dialog must be drawn');
  expect(box.y).toBeGreaterThanOrEqual(Math.max(area.y, 0));
  expect(box.y + box.height).toBeLessThanOrEqual(Math.min(area.y + area.height, height));
}

/** A window shorter than the form, as a phone's is with its bars and keyboard. */
async function shortWindow(page: Page, testInfo: TestInfo, phone: number, desktop: number) {
  const narrow = testInfo.project.name.startsWith('phone');
  await page.setViewportSize(
    narrow ? { width: 360, height: phone } : { width: 1280, height: desktop },
  );
}

/**
 * The state on screen, in light and in dark: axe (WCAG 2.1 AA), no sideways scroll, and a picture
 * of the window when asked.
 */
async function state(page: Page, testInfo: TestInfo, name: string) {
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await expect(page.locator('html')).toHaveClass(new RegExp(`\\b${scheme}\\b`));
    await settled(page);
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      // the sidebar's count names itself by aria-label (issue #262)
      .exclude('nav[aria-label="Principal"] a[href="/reminders"]')
      // a busy button's spinner and a toast on its way out are not this state's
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
    const file = `${name}-${viewportName(testInfo)}-${scheme === 'light' ? 'claro' : 'escuro'}.png`;
    await page.screenshot({ path: join(SHOTS, file), animations: 'disabled' });
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

/**
 * Holds the next `method` request to `url` until the test answers it through `request`; the others
 * go to the API.
 */
async function hold(page: Page, url: string, method: string) {
  let take: (route: Route) => void = () => undefined;
  const request = new Promise<Route>((resolve) => (take = resolve));
  await page.route(url, async (route) => {
    if (route.request().method() === method) take(route);
    else await route.fallback();
  });
  return { request };
}

async function answerWith(page: Page, url: string, method: string, status: number, code: string) {
  await page.route(url, async (route) => {
    if (route.request().method() !== method) return route.fallback();
    await route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify({ code, context: {} }),
    });
  });
}

/** For the pictures only: a window as tall as the frame's own board. */
async function boardHeight(page: Page, testInfo: TestInfo, phone: number, desktop = 800) {
  if (!SHOTS) return;
  const narrow = testInfo.project.name.startsWith('phone');
  await page.setViewportSize(
    narrow ? { width: 360, height: phone } : { width: 1280, height: desktop },
  );
}

async function openPreferences(page: Page) {
  await page.goto('/profile/notifications');
  await expect(page.getByRole('switch', { name: SWITCH })).toBeVisible();
  await page.getByRole('switch', { name: SWITCH }).scrollIntoViewIfNeeded();
}

async function openReminderForm(page: Page) {
  await page.goto(`/auction/${CODE}`);
  // the browser learns who is signed in a moment after the page loads
  await expect(page.getByRole('button', { name: /conta de/i })).toBeVisible();
  await page.getByRole('button', { name: 'Criar lembrete' }).click();
  const dialog = page.getByRole('dialog', { name: 'Criar lembrete' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test.describe('reminder e-mails off (BR-008-06)', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeEach(async ({ page }, testInfo) => {
    await signIn(page, testInfo);
    await reset(page);
  });

  test('turning them off asks with the count, cancels, says why in the list and asks before a new one', async ({
    page,
  }, testInfo) => {
    await createReminder(page, '1º Leilão', DAY);
    await createReminder(page, '2º Leilão', DAY);
    await createReminder(page, '2º Leilão', 7 * DAY, 'visitar o imóvel antes');
    // as the frame has the other two switches
    await savePreference(page, 'FOLLOWED_PROPERTY_CHANGE', false);
    await boardHeight(page, testInfo, 752);
    await openPreferences(page);
    const toggle = page.getByRole('switch', { name: SWITCH });

    // --- F4a: the confirmation, with the count
    await toggle.click();
    const confirm = page.getByRole('alertdialog', { name: TITLE });
    await expect(confirm).toContainText(
      'Você tem 3 lembretes agendados. Eles serão cancelados e você não receberá os e-mails.',
    );
    await expect(confirm.getByRole('button', { name: 'Manter lembretes' })).toBeFocused();
    await state(page, testInfo, 'f4a-desligar');
    if (testInfo.project.name.startsWith('phone')) {
      // frame F4a: on the phone the two actions stand on two rows, each label on one line
      const keep = await confirm.getByRole('button', { name: 'Manter lembretes' }).boundingBox();
      const off = await confirm.getByRole('button', { name: 'Desligar e cancelar' }).boundingBox();
      expect(off?.y).toBeGreaterThanOrEqual((keep?.y ?? 0) + (keep?.height ?? 0));
      expect(keep?.height).toBeLessThanOrEqual(46);
      expect(off?.height).toBeLessThanOrEqual(46);
    }

    // keeping them changes nothing and gives the focus back
    await confirm.getByRole('button', { name: 'Manter lembretes' }).click();
    await expect(confirm).toHaveCount(0);
    await expect(toggle).toBeChecked();
    await expect(toggle).toBeFocused();
    expect(await scheduled(page)).toHaveLength(3);

    // --- F4d state 6: confirmed
    await toggle.click();
    await confirm.getByRole('button', { name: 'Desligar e cancelar' }).click();
    const toast = page.getByRole('status').filter({ hasText: 'Preferência salva' });
    await expect(toast).toHaveText('Preferência salva. 3 lembretes cancelados.');
    await expect(toggle).not.toBeChecked();
    await expect(toggle).toBeFocused();
    await toast.hover();
    await state(page, testInfo, 'f4d-06-confirmado');
    expect(await scheduled(page)).toEqual([]);
    const cancelled = (await reminders(page)).filter(
      (reminder) => reminder.cancelReason === 'REMINDER_EMAILS_OFF',
    );
    expect(cancelled.length).toBeGreaterThanOrEqual(3);

    // --- F4d state 10 and the list of the real API
    await boardHeight(page, testInfo, 752);
    await page.goto('/reminders');
    await expect(
      page.getByRole('heading', { level: 2, name: 'Você não tem lembretes agendados' }),
    ).toBeVisible();
    await state(page, testInfo, 'f4d-10-agendados');
    // frames F4b and F4d state 10: the count stands beside the tab's name
    const tab = await page.getByRole('tab', { name: /^Agendados/ }).boundingBox();
    expect(tab?.height).toBeLessThanOrEqual(50);
    await boardHeight(page, testInfo, 1560, 985);
    await page.getByRole('tab', { name: /^Histórico/ }).click();
    await expect(page.getByText(REASON).first()).toBeVisible();
    await state(page, testInfo, 'f4b-historico-api');

    // --- F4c: the form asks to turn them on first
    await boardHeight(page, testInfo, 1100);
    const dialog = await openReminderForm(page);
    await expect(dialog.getByText(OFF_TITLE)).toBeVisible();
    const turnOn = dialog.getByRole('button', { name: 'Ligar lembretes por e-mail' });
    await expect(turnOn).toBeFocused();
    await expect(dialog.getByRole('button', { name: 'Criar lembrete' })).toBeDisabled();
    await state(page, testInfo, 'f4c-criar-desligados');

    // --- F4d state 8: turned on from here
    await turnOn.click();
    await expect(dialog.getByRole('status')).toHaveText(
      'Lembretes por e-mail ligados. Você já pode criar este lembrete.',
    );
    const create = dialog.getByRole('button', { name: 'Criar lembrete' });
    await expect(create).toBeFocused();
    await state(page, testInfo, 'f4d-08-ligado');
    // what was cancelled stays cancelled
    expect(await scheduled(page)).toEqual([]);
    await create.click();
    await expect(page.getByRole('status').filter({ hasText: 'Lembrete criado' })).toBeVisible();
    expect(await scheduled(page)).toHaveLength(1);

    // --- F4d state 1: one reminder
    await boardHeight(page, testInfo, 752);
    await openPreferences(page);
    await toggle.click();
    await expect(confirm).toContainText(
      'Você tem 1 lembrete agendado. Ele será cancelado e você não receberá o e-mail.',
    );
    await state(page, testInfo, 'f4d-01-um-so');
    await confirm.getByRole('button', { name: 'Desligar e cancelar' }).click();
    await expect(toast).toHaveText('Preferência salva. 1 lembrete cancelado.');

    // --- F4d state 5: none scheduled, no dialog
    await openPreferences(page);
    await toggle.click();
    await expect(toast).toHaveText('Preferência salva');
    await expect(toggle).toBeChecked();
    await toggle.click();
    await expect(toggle).not.toBeChecked();
    await expect(toast).toHaveText('Preferência salva');
    await expect(confirm).toHaveCount(0);
    await toast.hover();
    await state(page, testInfo, 'f4d-05-sem-lembretes');

    await savePreference(page, 'FOLLOWED_PROPERTY_CHANGE', true);
  });

  test('counting, cancelling and a failure of the confirmation (states 2, 3 and 4)', async ({
    page,
  }, testInfo) => {
    await createReminder(page, '1º Leilão', DAY);
    await createReminder(page, '2º Leilão', DAY);
    await createReminder(page, '2º Leilão', 7 * DAY);
    await openPreferences(page);
    const toggle = page.getByRole('switch', { name: SWITCH });
    const confirm = page.getByRole('alertdialog', { name: TITLE });

    // state 4: counting
    const counting = await hold(page, COUNT, 'GET');
    await toggle.click();
    await expect(toggle).toBeDisabled();
    await expect(toggle).toBeChecked();
    await state(page, testInfo, 'f4d-04-contando');
    await (await counting.request).continue();
    await expect(confirm).toBeVisible();
    await page.unroute(COUNT);

    // state 2: cancelling, the dialog cannot be left
    const saving = await hold(page, PREFERENCES, 'PUT');
    await confirm.getByRole('button', { name: 'Desligar e cancelar' }).click();
    await expect(confirm.getByRole('button', { name: 'Desligando…' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    await page.keyboard.press('Escape');
    await expect(confirm.getByRole('button', { name: 'Manter lembretes' })).toBeDisabled();
    await state(page, testInfo, 'f4d-02-cancelando');

    // state 3: it failed, nothing changed
    await (
      await saving.request
    ).fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'INTERNAL_ERROR', context: {} }),
    });
    await expect(confirm.getByRole('alert')).toHaveText(FAILED);
    await state(page, testInfo, 'f4d-03-falhou');
    await confirm.getByRole('button', { name: 'Manter lembretes' }).click();
    await expect(toggle).toBeChecked();
    expect(await scheduled(page)).toHaveLength(3);

    // state 4: the count itself failed
    await answerWith(page, COUNT, 'GET', 500, 'INTERNAL_ERROR');
    await toggle.click();
    await expect(page.getByRole('alert').filter({ hasText: FAILED })).toBeVisible();
    await expect(toggle).toBeChecked();
    await expect(confirm).toHaveCount(0);
    await state(page, testInfo, 'f4d-04-contagem-falhou');
  });

  test('turning on from the form: held, refused and changed too often (states 7 and 9)', async ({
    page,
  }, testInfo) => {
    await savePreference(page, 'PROPERTY_DATE_REMINDER', false);
    await boardHeight(page, testInfo, 1100);
    const dialog = await openReminderForm(page);
    const turnOn = dialog.getByRole('button', { name: 'Ligar lembretes por e-mail' });

    // state 7: turning on
    const saving = await hold(page, PREFERENCES, 'PUT');
    await turnOn.click();
    await expect(dialog.getByRole('button', { name: 'Ligando…' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    await expect(dialog.getByRole('button', { name: 'Cancelar' })).toBeDisabled();
    await state(page, testInfo, 'f4d-07-ligando');

    // state 9: it could not
    await (
      await saving.request
    ).fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'INTERNAL_ERROR', context: {} }),
    });
    await expect(dialog.getByRole('alert')).toHaveText(
      'Não foi possível ligar os lembretes. Tente de novo.',
    );
    await expect(turnOn).toBeEnabled();
    await state(page, testInfo, 'f4d-09-nao-ligou');

    await page.unroute(PREFERENCES);
    await answerWith(page, PREFERENCES, 'PUT', 429, 'TOO_MANY_REQUESTS');
    await turnOn.click();
    await expect(dialog.getByRole('alert')).toHaveText(
      'Você alterou as preferências muitas vezes. Tente de novo em instantes.',
    );
    await state(page, testInfo, 'f4d-09-muitas-alteracoes');
    await savePreference(page, 'PROPERTY_DATE_REMINDER', true);
  });

  test('changing a lead time with the e-mails off shows the same note and keeps "Salvar"', async ({
    page,
  }, testInfo) => {
    await createReminder(page, '2º Leilão', DAY);
    // a reminder scheduled with the e-mails off is one an earlier release left: the API cannot make
    // one now, so the test answers the preferences in its place
    await page.route(PREFERENCES, async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as {
        preferences: { eventType: string; channels: { enabled: boolean }[] }[];
      };
      for (const preference of body.preferences) {
        if (preference.eventType === 'PROPERTY_DATE_REMINDER') {
          for (const channel of preference.channels) channel.enabled = false;
        }
      }
      await route.fulfill({ response, json: body });
    });
    await page.goto('/reminders');
    await page.getByRole('button', { name: /^Editar antecedência/ }).click();
    const edit = page.getByRole('dialog', { name: 'Alterar antecedência' });
    await expect(edit.getByText(OFF_TITLE)).toBeVisible();
    await edit.getByRole('button', { name: '3 dias' }).click();
    await expect(edit.getByRole('button', { name: 'Salvar' })).toBeEnabled();
    await state(page, testInfo, 'f4d-alterar-antecedencia');
  });

  test('the frame’s reminder list: three cancelled with the reason and one sent', async ({
    page,
  }, testInfo) => {
    const row = (
      id: string,
      title: string,
      roundLabel: string,
      dateAt: string,
      leadMinutes: number,
      sendAt: string,
      extra: Record<string, unknown> = {},
    ) => ({
      _id: id,
      auctionCode: CODE,
      roundLabel,
      dateAt,
      leadMinutes,
      sendAt,
      state: 'CANCELLED',
      cancelReason: 'REMINDER_EMAILS_OFF',
      sentAt: null,
      description: null,
      createdAt: '2026-12-01T12:00:00.000Z',
      auction: { _id: id, code: CODE, title, city: 'Natal', state: 'RN', detailsUrl: null },
      ...extra,
    });
    // the frame's own four, answered in the API's place
    const items = [
      row(
        '1',
        'Casa em Capim Macio',
        '2º Leilão',
        '2027-01-20T12:00:00Z',
        7 * DAY,
        '2027-01-13T12:00:00Z',
      ),
      row(
        '2',
        'Apartamento em Ponta Negra',
        '1º Leilão',
        '2027-01-12T17:00:00Z',
        3 * DAY,
        '2027-01-09T17:00:00Z',
      ),
      row(
        '3',
        'Casa em Lagoa Nova',
        '2º Leilão',
        '2027-01-08T13:00:00Z',
        DAY,
        '2027-01-07T13:00:00Z',
        {
          description: 'visitar o imóvel antes',
        },
      ),
      row(
        '4',
        'Terreno em Candelária',
        '1º Leilão',
        '2026-12-11T13:00:00Z',
        DAY,
        '2026-12-10T13:00:00Z',
        {
          state: 'SENT',
          cancelReason: null,
          sentAt: '2026-12-10T13:00:00Z',
        },
      ),
    ];
    await page.route('**/api/reminders?*', (route) =>
      route.fulfill({ json: { items, total: items.length, page: 1, pageSize: 100 } }),
    );
    await boardHeight(page, testInfo, 1560, 985);
    await page.goto('/reminders');
    await page.getByRole('tab', { name: 'Histórico 4' }).click();

    await expect(page.getByRole('article')).toHaveCount(4);
    await expect(page.getByText(REASON)).toHaveCount(3);
    // frame F4b: the two tabs fit, with no arrows to scroll between them
    await expect(page.locator('.MuiTabs-scrollButtons')).toHaveCount(0);
    await state(page, testInfo, 'f4b-cancelados');
  });

  // DS-19, DS-21: the form's errors stand above the action that brings them, so each one is scrolled
  // into view, every time it appears
  test('a refused create brings the reason into view, again when pressed again', async ({
    page,
  }, testInfo) => {
    const real = page.viewportSize();
    // 360 × 740 does not fit the form; a desktop window has to be short for the same
    await shortWindow(page, testInfo, 740, 600);
    await answerWith(page, '**/api/reminders', 'POST', 409, 'REMINDER_DAILY_LIMIT_REACHED');
    const dialog = await openReminderForm(page);
    const create = dialog.getByRole('button', { name: 'Criar lembrete' });
    const alert = dialog.getByRole('alert');
    for (const press of [1, 2]) {
      expect(await toEnd(dialog), 'the form is longer than the window').toBeGreaterThan(0);
      if (press === 2) await expect(alert).not.toBeInViewport();
      await create.click();
      await expect(alert).toHaveText(DAILY_LIMIT);
      await expectInDialogView(page, dialog, alert);
      // the focus stays where the person has it
      await expect(create).toBeFocused();
    }

    // the pictures, in the viewport's own window
    if (!SHOTS || !real) return;
    await dialog.getByRole('button', { name: 'Cancelar' }).click();
    await page.setViewportSize(real);
    await page.getByRole('button', { name: 'Criar lembrete' }).click();
    await toEnd(dialog);
    await create.click();
    await expectInDialogView(page, dialog, alert);
    await windowShot(page, testInfo, 'limite-diario');
    await state(page, testInfo, 'f4c-limite-diario');
  });

  test('a repeated reminder comes into view too', async ({ page }, testInfo) => {
    await createReminder(page, '1º Leilão', DAY);
    await shortWindow(page, testInfo, 740, 600);
    const dialog = await openReminderForm(page);
    const create = dialog.getByRole('button', { name: 'Criar lembrete' });

    // the API's own refusal: the form opens on the reminder that already exists
    expect(await toEnd(dialog)).toBeGreaterThan(0);
    await create.click();
    const alert = dialog.getByRole('alert');
    await expect(alert).toHaveText('Você já tem um lembrete igual a este: 1º Leilão, 1 dia antes.');
    await expectInDialogView(page, dialog, alert);
  });

  // turned off since the form opened: the whole notice comes into view, with the focus on its button
  test('e-mails turned off meanwhile bring the whole notice into view', async ({
    page,
  }, testInfo) => {
    await shortWindow(page, testInfo, 740, 600);
    const dialog = await openReminderForm(page);
    const create = dialog.getByRole('button', { name: 'Criar lembrete' });
    await savePreference(page, 'PROPERTY_DATE_REMINDER', false);
    expect(await toEnd(dialog)).toBeGreaterThan(0);
    await create.click();
    const turnOn = dialog.getByRole('button', { name: 'Ligar lembretes por e-mail' });
    await expect(turnOn).toBeFocused();
    await expectInDialogView(page, dialog, dialog.getByText(OFF_TITLE));
    await expectInDialogView(page, dialog, turnOn);
    await savePreference(page, 'PROPERTY_DATE_REMINDER', true);
  });

  test('a refused change of the lead time brings the reason into view, again too', async ({
    page,
  }, testInfo) => {
    await createReminder(page, '2º Leilão', DAY);
    const real = page.viewportSize();
    await shortWindow(page, testInfo, 560, 500);
    await answerWith(page, '**/api/reminders/*', 'PATCH', 429, 'TOO_MANY_REQUESTS');
    await page.goto('/reminders');
    const open = page.getByRole('button', { name: /^Editar antecedência/ });
    await open.click();
    const dialog = page.getByRole('dialog', { name: 'Alterar antecedência' });
    await dialog.getByRole('button', { name: '3 dias' }).click();
    const save = dialog.getByRole('button', { name: 'Salvar' });
    const alert = dialog.getByRole('alert');
    for (const press of [1, 2]) {
      expect(await toEnd(dialog), 'the form is longer than the window').toBeGreaterThan(0);
      if (press === 2) await expect(alert).not.toBeInViewport();
      await save.click();
      await expect(alert).toHaveText(
        'Muitas solicitações em pouco tempo. Aguarde alguns minutos e tente novamente.',
      );
      await expectInDialogView(page, dialog, alert);
      await expect(save).toBeFocused();
    }

    if (!SHOTS || !real) return;
    await dialog.getByRole('button', { name: 'Cancelar' }).click();
    await page.setViewportSize(real);
    await open.click();
    await dialog.getByRole('button', { name: '3 dias' }).click();
    await toEnd(dialog);
    await save.click();
    await expectInDialogView(page, dialog, alert);
    await windowShot(page, testInfo, 'alterar-antecedencia');
    await state(page, testInfo, 'f4d-alterar-antecedencia-erro');
  });

  test('a rate limited switch brings the alert at the top into view, each time', async ({
    page,
  }, testInfo) => {
    await shortWindow(page, testInfo, 560, 500);
    await answerWith(page, PREFERENCES, 'PUT', 429, 'TOO_MANY_REQUESTS');
    await openPreferences(page);
    const toggle = page.getByRole('switch', { name: SWITCH });
    const limited = page.getByRole('alert').filter({ hasText: TOO_MANY });
    for (const press of [1, 2]) {
      // the switch as low in the window as the page lets it be: the top of the page is out of sight
      await toggle.evaluate((input) => input.scrollIntoView({ block: 'end' }));
      if (press === 2) await expect(limited).not.toBeInViewport();
      await toggle.click();
      await expect(limited).toBeInViewport({ ratio: 1 });
      await expect(toggle).toBeFocused();
      // below the top bar, which stays over the page as it scrolls
      const bar = await page.locator('header').first().boundingBox();
      const box = await limited.boundingBox();
      expect(box?.y).toBeGreaterThanOrEqual((bar?.y ?? 0) + (bar?.height ?? 0));
    }
  });

  test('a count that fails brings the line under the switch into view, each time', async ({
    page,
  }) => {
    await answerWith(page, COUNT, 'GET', 500, 'INTERNAL_ERROR');
    await openPreferences(page);
    const toggle = page.getByRole('switch', { name: SWITCH });
    const failed = page.getByRole('alert').filter({ hasText: FAILED });
    for (const press of [1, 2]) {
      // the switch as low in the window as the page lets it be: the line under it does not fit
      await toggle.evaluate((input) => input.scrollIntoView({ block: 'end' }));
      if (press === 2) await expect(failed).not.toBeInViewport({ ratio: 1 });
      await toggle.click();
      await expect(failed).toBeInViewport({ ratio: 1 });
      await expect(toggle).toBeFocused();
    }
  });
});
