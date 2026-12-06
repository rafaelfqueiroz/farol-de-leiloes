// TESTING §6, TS-21..TS-23: Playwright against the E2E Compose stack (e2e/compose.e2e.yml), which
// e2e/global-setup.ts brings up and tears down. Specs live in e2e/ as *.spec.ts, which the
// Vitest projects never collect (they take *.test.ts[x] only).
import { defineConfig, devices } from '@playwright/test';

const WEB_PORT = process.env.E2E_WEB_PORT ?? '38101';
const CI = Boolean(process.env.CI);

// The specs that run per viewport; the time-zone check runs only in its own projects.
const TIME_ZONE_SPECS = /brasilia-time\.spec\.ts/;
// SPEC-003 BR-003-03: an announced window puts a notice on every shell page, so the specs that
// announce one run alone, after all the others, one viewport at a time.
const MAINTENANCE_SPECS = /maintenance-journey\.spec\.ts/;
// SPEC-007: the favourites journey saves favourites on the seeded investor, which puts a count in
// the sidebar of every page that account opens; so it runs alone, after all the others, one
// viewport at a time, and removes what it saved.
const FAVORITES_SPECS = /favorites-journey\.spec\.ts/;
// SPEC-007: the saved-filters journey saves filters on the same account, which the picker of its
// search lists; so it runs alone too, after the favourites one, and removes what it saved.
const SAVED_FILTERS_SPECS = /saved-filters-journey\.spec\.ts/;
// SPEC-007: the reminders journey creates a reminder on the same account, which the sidebar counts
// on every page that account opens; so it runs alone too, after the saved-filters one, and removes
// what it created.
const REMINDERS_SPECS = /reminders-journey\.spec\.ts/;
const ALONE = [MAINTENANCE_SPECS, FAVORITES_SPECS, SAVED_FILTERS_SPECS, REMINDERS_SPECS];
const DESKTOP = { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } };
const PHONE_360 = {
  ...devices['Desktop Chrome'],
  viewport: { width: 360, height: 740 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 2,
};

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: true,
  forbidOnly: CI,
  // TS-31: a failing check is fixed, not retried.
  retries: 0,
  workers: CI ? 2 : 4,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    // TS-23 / BR-003-12: every page on a desktop viewport and a 360 px phone.
    { name: 'desktop', testIgnore: [TIME_ZONE_SPECS, ...ALONE], use: DESKTOP },
    { name: 'phone-360', testIgnore: [TIME_ZONE_SPECS, ...ALONE], use: PHONE_360 },
    // BR-003-23: the property page shows Brasília time whatever the browser's zone.
    {
      name: 'tz-manaus',
      testMatch: TIME_ZONE_SPECS,
      use: { ...devices['Desktop Chrome'], timezoneId: 'America/Manaus' },
    },
    {
      name: 'tz-lisbon',
      testMatch: TIME_ZONE_SPECS,
      use: { ...devices['Desktop Chrome'], timezoneId: 'Europe/Lisbon' },
    },
    {
      name: 'maintenance-desktop',
      testMatch: MAINTENANCE_SPECS,
      dependencies: ['desktop', 'phone-360', 'tz-manaus', 'tz-lisbon'],
      use: DESKTOP,
    },
    {
      name: 'maintenance-phone-360',
      testMatch: MAINTENANCE_SPECS,
      dependencies: ['maintenance-desktop'],
      use: PHONE_360,
    },
    {
      name: 'favorites-desktop',
      testMatch: FAVORITES_SPECS,
      dependencies: ['maintenance-phone-360'],
      use: DESKTOP,
    },
    {
      name: 'favorites-phone-360',
      testMatch: FAVORITES_SPECS,
      dependencies: ['favorites-desktop'],
      use: PHONE_360,
    },
    {
      name: 'saved-filters-desktop',
      testMatch: SAVED_FILTERS_SPECS,
      dependencies: ['favorites-phone-360'],
      use: DESKTOP,
    },
    {
      name: 'saved-filters-phone-360',
      testMatch: SAVED_FILTERS_SPECS,
      dependencies: ['saved-filters-desktop'],
      use: PHONE_360,
    },
    {
      name: 'reminders-desktop',
      testMatch: REMINDERS_SPECS,
      dependencies: ['saved-filters-phone-360'],
      use: DESKTOP,
    },
    {
      name: 'reminders-phone-360',
      testMatch: REMINDERS_SPECS,
      dependencies: ['reminders-desktop'],
      use: PHONE_360,
    },
  ],
});
