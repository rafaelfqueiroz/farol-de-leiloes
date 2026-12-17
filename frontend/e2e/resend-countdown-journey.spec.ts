// TESTING §6, SPEC-001 BR-001-04, BR-001-06, SC-04: the wait between two confirmation links, on
// every screen that offers one, against the stack. Each test signs up its own unconfirmed account.
// The first link and the refusal that follows it are the real API's; the hourly limit (it takes
// five links, two minutes apart), a failed send and the per-address limit (off in this stack) are
// answered by the test in the BFF's place. The browser's clock is moved to reach zero.
//
// E2E_SHOTS_DIR=<dir> also saves a screenshot of each state, in both colour schemes.
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';

const PASSWORD = 'Farol-E2E-reenvio-2026';
const SHOTS = process.env.E2E_SHOTS_DIR;
const RESEND = '**/api/auth/resend-verification';

const REFUSED = 'Muitas solicitações em pouco tempo. Aguarde para pedir um novo link.';
const FAILED = 'Ocorreu um erro no servidor. Tente novamente em instantes.';
const PER_ADDRESS = 'Muitas solicitações em pouco tempo. Aguarde alguns minutos e tente novamente.';
const SENT = /^Enviamos um novo link para /;

interface Screen {
  name: string;
  path: string;
  /** The words of the screen's own button. */
  label: string;
  /** How many "Reenviar" buttons the page holds: the shell banner's counts. */
  buttons: number;
  sent: RegExp;
  /** A part of the page to picture besides what the window shows. */
  section?: (page: Page) => Locator;
}

const SCREENS: Screen[] = [
  { name: 'banner', path: '/search', label: 'Reenviar link', buttons: 1, sent: SENT },
  {
    name: 'notifications',
    path: '/profile/notifications',
    label: 'Reenviar link',
    buttons: 2,
    sent: SENT,
  },
  {
    name: 'support',
    path: '/support',
    label: 'Reenviar e-mail de confirmação',
    buttons: 2,
    sent: SENT,
    // the form's card is below the questions on a phone
    section: (page) => page.locator('section[aria-labelledby="fm-h"]'),
  },
  {
    name: 'verify-email',
    path: '/verify-email',
    label: 'Reenviar e-mail de verificação',
    buttons: 1,
    sent: /^E-mail de verificação enviado com sucesso!/,
  },
];

async function signUp(page: Page, testInfo: TestInfo, tag: string) {
  const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  await page.goto('/register');
  await page.getByLabel('Nome').fill('Pessoa Teste E2E');
  await page
    .getByLabel('E-mail')
    .fill(`reenvio.${tag}.${testInfo.project.name}.${suffix}@farol.test`);
  await page.getByLabel(/^Senha/).fill(PASSWORD);
  await page.getByLabel('Confirmar senha').fill(PASSWORD);
  await expect(page.getByText(/Versões vigentes: termos/)).toBeVisible();
  await page.getByRole('checkbox', { name: /^Li e aceito os Termos de uso/ }).check();
  await page.getByRole('button', { name: 'Criar conta', exact: true }).click();
  await page.waitForURL('**/verify-email');
}

const resendButtons = (page: Page) => page.getByRole('button', { name: /^(Reenvi|Enviando)/ });
const widths = (page: Page) =>
  resendButtons(page).evaluateAll((all) => all.map((each) => each.getBoundingClientRect().width));

/**
 * Checks the state in both schemes (no button changed width, no sideways scroll, axe) and pictures
 * it when asked.
 */
async function state(
  page: Page,
  testInfo: TestInfo,
  screen: Screen,
  name: string,
  initial: number[],
) {
  expect(await widths(page), `${name}: a button changed width`).toEqual(initial);
  // no alert cuts its own words off, the e-mail address included
  expect(
    await page
      .locator('.MuiAlert-message')
      .evaluateAll((all) => all.filter((each) => each.scrollWidth > each.clientWidth).length),
    `${name}: an alert with its text cut off`,
  ).toBe(0);
  // A focused button that waits keeps the name it was read with (so it is not read each second),
  // while its label counts on: the checks below read the page with focus elsewhere.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator('html')).toHaveClass(new RegExp(colorScheme));
    // the colours of the new scheme arrive by transitions, an inherited one level by level: read
    // the page once none is left
    await page.evaluate(async () => {
      const running = () =>
        document.getAnimations().filter((animation) => animation instanceof CSSTransition);
      for (let left = running(); left.length > 0; left = running()) {
        await Promise.all(left.map((each) => each.finished.catch(() => undefined)));
      }
    });
    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    // the rule ids and the elements, so a failure says what to fix
    const violations = axe.violations.map(({ id, nodes }) => ({
      id,
      targets: nodes.map((node) => `${node.target.join(' ')} ${node.failureSummary ?? ''}`),
    }));
    expect(violations, `${name} in ${colorScheme}`).toEqual([]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      'no sideways scroll',
    ).toBe(true);
    if (!SHOTS) continue;
    const file = `${testInfo.project.name}-${screen.name}-${name}-${colorScheme}`;
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: join(SHOTS, `${file}.png`), animations: 'disabled' });
    if (screen.section) {
      await screen
        .section(page)
        .screenshot({ path: join(SHOTS, `${file}-section.png`), animations: 'disabled' });
    }
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

/** Every button of the page waits, and says a time that matches. */
async function expectWaiting(page: Page, screen: Screen, time: RegExp) {
  const buttons = resendButtons(page);
  await expect(buttons).toHaveCount(screen.buttons);
  for (const button of await buttons.all()) {
    await expect(button).toHaveText(time, { useInnerText: true });
    await expect(button).toHaveAttribute('aria-disabled', 'true');
  }
  // said once, in one place
  await expect(page.getByRole('status').filter({ hasText: /^Reenviar em / })).toHaveCount(1);
}

async function expectReady(page: Page, screen: Screen) {
  const buttons = resendButtons(page);
  await expect(buttons).toHaveCount(screen.buttons);
  for (const button of await buttons.all()) {
    await expect(button).toHaveText(/^Reenviar (link|e-mail de)/, { useInnerText: true });
    await expect(button).not.toHaveAttribute('aria-disabled', 'true');
  }
}

function answerResend(page: Page, status: number, code: string, context: object = {}) {
  return page.route(RESEND, (route) => route.fulfill({ status, json: { code, context } }));
}

test.describe('confirmation resend countdown (BR-001-06)', () => {
  for (const screen of SCREENS) {
    test(`goes through every state on ${screen.name}`, async ({ page }, testInfo) => {
      await page.clock.install();
      await signUp(page, testInfo, screen.name);
      await page.goto(screen.path);

      // the screen's own button is the last one: the banner's comes first
      const own = resendButtons(page).last();
      await expectReady(page, screen);
      await expect(own).toHaveText(screen.label, { useInnerText: true });
      // the widths every later state must keep
      await page.evaluate(() => document.fonts.ready);
      const initial = await widths(page);
      await state(page, testInfo, screen, '1-before', initial);

      // the real API: sent, with its two minutes
      await own.click();
      await expect(page.getByText(screen.sent).first()).toBeVisible();
      await expectWaiting(page, screen, /^Reenviar em (2:00|1:5\d)$/);
      await expect(own).toBeFocused();
      await state(page, testInfo, screen, '2-sent', initial);

      // zero on the browser's clock
      await page.clock.fastForward('02:01');
      await expectReady(page, screen);
      await expect(page.getByText(screen.sent).first()).toBeVisible();
      await state(page, testInfo, screen, '3-sent-at-zero', initial);

      // the API's clock has not moved: it refuses, and its seconds start the count again
      await own.click();
      await expect(page.getByText(REFUSED).first()).toBeVisible();
      await expectWaiting(page, screen, /^Reenviar em (2:00|1:\d\d|0:\d\d)$/);
      await state(page, testInfo, screen, '4-refused', initial);

      // nothing is persisted: a reload starts enabled, and the API refuses again
      await page.reload();
      await expectReady(page, screen);
      await own.click();
      await expect(page.getByText(REFUSED).first()).toBeVisible();
      await expectWaiting(page, screen, /^Reenviar em (2:00|1:\d\d|0:\d\d)$/);
      await page.clock.fastForward('02:01');
      await expectReady(page, screen);
      await expect(page.getByText(REFUSED)).toHaveCount(0);
      await state(page, testInfo, screen, '5-normal-again', initial);

      await answerResend(page, 429, 'CONFIRMATION_RESEND_LIMITED', { retryAfterSeconds: 2830 });
      await own.click();
      await expectWaiting(page, screen, /^Reenviar em 47:(10|0\d)$/);
      await state(page, testInfo, screen, '6-hourly-limit', initial);
      await page.clock.fastForward('47:11');
      await expectReady(page, screen);

      await answerResend(page, 500, 'INTERNAL_ERROR');
      await own.click();
      await expect(page.getByText(FAILED)).toBeVisible();
      await expectReady(page, screen);
      await state(page, testInfo, screen, '7-failed-send', initial);

      await answerResend(page, 429, 'TOO_MANY_REQUESTS');
      await own.click();
      await expect(page.getByText(PER_ADDRESS)).toBeVisible();
      await expectReady(page, screen);
      await state(page, testInfo, screen, '8-per-address-limit', initial);

      // a request held open, to see the button while it runs, then the longest wait taken
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => (release = resolve));
      await page.route(RESEND, async (route) => {
        await held;
        await route.fulfill({ status: 200, json: { message: 'ok', retryAfterSeconds: 7200 } });
      });
      await own.click();
      await expect(own).toHaveAttribute('aria-busy', 'true');
      await state(page, testInfo, screen, '9-sending', initial);
      release();
      await expectWaiting(page, screen, /^Reenviar em (120:00|119:5\d)$/);
      await state(page, testInfo, screen, '10-longest-wait', initial);
    });
  }

  test('is one wait across the app, kept through navigation', async ({ page }, testInfo) => {
    await signUp(page, testInfo, 'navigation');
    await page.goto('/reminders');
    await resendButtons(page).click();
    await expect(resendButtons(page)).toHaveText(/^Reenviar em (2:00|1:5\d)$/, {
      useInnerText: true,
    });

    // client navigations only: a reload would forget it
    await page.getByRole('link', { name: 'preferências de notificação' }).click();
    await expect(page).toHaveURL(/\/profile\/notifications$/);
    await expect(resendButtons(page)).toHaveText([/^Reenviar em 1:\d\d$/, /^Reenviar em 1:\d\d$/], {
      useInnerText: true,
    });
  });
});
