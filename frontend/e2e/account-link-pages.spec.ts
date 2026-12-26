// SPEC-001, SC-15, SC-02: the pages of the recovery and confirmation links send no referrer and ask
// not to be indexed, and the calls made from them name the site as their origin, so they pass the
// BFF's origin check. The links used here belong to no account: the API's own refusal shows that
// the call reached it.
import { expect, test, type Response } from '@playwright/test';
import { ACCOUNTS } from './support/accounts';
import { NO_REUSE } from './support/api';

const RECOVERY_LINK = '/reset-password/e2e-invalid-token';
const CONFIRMATION_LINK = '/verify-email/e2e-invalid-token';

function expectLinkPageHeaders(opened: Response | null) {
  expect(opened?.headers()['referrer-policy']).toBe('no-referrer');
  expect(opened?.headers()['x-robots-tag']).toBe('noindex, nofollow');
}

/** A call of the page: its origin is the site's, it carries no referrer, and this is the answer. */
async function expectSameOriginCall(answer: Response, status: number) {
  const sent = await answer.request().allHeaders();
  expect(sent.origin).toBe(new URL(answer.url()).origin);
  expect(sent.referer).toBeUndefined();
  expect(answer.status()).toBe(status);
}

function answerTo(path: string) {
  return (response: Response) =>
    response.request().method() === 'POST' && new URL(response.url()).pathname === path;
}

test('the recovery link page: its headers, and the new password reaches the API', async ({
  page,
}) => {
  expectLinkPageHeaders(await page.goto(RECOVERY_LINK));

  await page.getByLabel(/^Nova Senha/).fill('Farol-E2E-nova-senha-2026');
  await page.getByLabel(/^Confirmar Nova Senha/).fill('Farol-E2E-nova-senha-2026');
  const answered = page.waitForResponse(answerTo('/api/auth/reset-password'));
  await page.getByRole('button', { name: 'Redefinir Senha' }).click();

  const answer = await answered;
  await expectSameOriginCall(answer, 400);
  expect(await answer.json()).toMatchObject({ code: 'INVALID_RESET_TOKEN' });
});

test('the confirmation link page: its headers, and the confirmation reaches the API', async ({
  page,
}) => {
  const answered = page.waitForResponse(answerTo('/api/auth/verify-email'));
  expectLinkPageHeaders(await page.goto(CONFIRMATION_LINK));

  const answer = await answered;
  await expectSameOriginCall(answer, 400);
  expect(await answer.json()).toMatchObject({ code: 'INVALID_VERIFICATION_TOKEN' });

  // the policy stays with the document when the app moves on: signing in from there still works
  await page.getByRole('link', { name: 'Ir para o login' }).click();
  await page.waitForURL('**/login');
  await page.getByLabel(/^E-mail/).fill(ACCOUNTS.investor.email);
  await page.getByLabel(/^Senha/).fill(ACCOUNTS.investor.password);
  const signedIn = page.waitForResponse(answerTo('/api/auth/login'));
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expectSameOriginCall(await signedIn, 200);
});

test('the pages without a link keep the headers of the rest of the site', async ({ page }) => {
  for (const path of ['/reset-password', '/verify-email']) {
    const opened = await page.request.get(path, { headers: NO_REUSE });
    expect(opened.status(), path).toBe(200);
    expect(opened.headers()['referrer-policy'], path).toBe('strict-origin-when-cross-origin');
    expect(opened.headers()['x-robots-tag'], path).toBeUndefined();
  }
});
