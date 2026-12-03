// BR-003-23, BR-003-25, BR-003-28: an auction Caixa publishes as "26/01/2026 - 10h00" shows that
// Brasília wall clock on the property page whatever the browser's zone. Runs only in the
// tz-manaus (UTC−4) and tz-lisbon (UTC+0 in January) projects, where a page that formatted in
// the device's zone would show 09:00 or 13:00.
import { expect, test } from '@playwright/test';
import { FIXTURE_AUCTIONS } from './support/accounts';

// A property with collected rounds: the date is the round's (the list's own date of a property
// whose details are pending is not shown as a round, BR-005-22). The seed writes every round at
// 10h00 Brasília (catalog.ts `brasiliaInstantAt`).
const PROPERTY_PAGE = `/auction/${FIXTURE_AUCTIONS.SFI_FIRST_ROUND_RUNNING}`;

test('the property page shows its rounds at 10:00 in Brasília time', async ({ page }) => {
  await page.goto(PROPERTY_PAGE);
  const rounds = page.locator('section', { has: page.getByRole('heading', { name: 'Leilões' }) });
  await expect(rounds).toContainText(/\d{2}\/\d{2}\/\d{4} 10:00/);
  await expect(rounds).not.toContainText(/\d{2}\/\d{2}\/\d{4} (09|13):00/);
});

// BR-003-23: "where a time of day appears, it is marked as Brasília time" (DateText, #138): the
// price card's round carries the marker; the rounds table says the zone once for its section.
test('the time of day is marked "(horário de Brasília)"', async ({ page }) => {
  await page.goto(PROPERTY_PAGE);
  await expect(page.getByRole('complementary', { name: 'Preço e leilão' })).toContainText(
    /\d{2}\/\d{2}\/\d{4} 10:00 \(horário de Brasília\)/,
  );
});
