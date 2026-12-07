import react from '@vitejs/plugin-react';
import { configDefaults, defineConfig } from 'vitest/config';

const dateTests = [
  'lib/dates.test.ts',
  'lib/brasilia-date-adapter.test.ts',
  'app/components/DateField.dst.test.tsx',
  // BR-003-23: "(horário de Brasília)" and the Brasília day must not move with the device zone.
  'app/components/patterns/DateText.test.tsx',
  // BR-003-23, AR-24: the round date on a result card is Brasília time on any device.
  'app/components/AuctionCard.dates.test.tsx',
  // BR-005-17, AR-24: the property page's price panel stamps Brasília time on any device.
  'app/components/auction/AuctionPricePanel.dates.test.tsx',
  // BR-003-23: the maintenance notice reads the same on any device.
  'app/components/maintenance/MaintenanceBanner.dates.test.tsx',
  // SPEC-007 BR-007-14, AR-23: the send time is the date minus the lead time, on any device zone.
  'lib/reminder-schedule.test.ts',
];

export default defineConfig({
  plugins: [react()],
  // Vite 8 resolves the `@/` alias from tsconfig natively (DV-09)
  resolve: { tsconfigPaths: true },
  test: {
    environment: 'jsdom',
    // TS-06, AR-23: date regressions must also fail on a developer's Brasília host.
    env: { TZ: 'Asia/Tokyo' },
    setupFiles: ['./test/setup.ts'],
    exclude: [...configDefaults.exclude, '.next/**'],
    // TS-11, AR-23: forks apply the host zone before jsdom/MUI load. Keep the rest of the
    // suite in Tokyo; repeat only focused picker timezone cases and its bridge.
    projects: [
      {
        extends: true as const,
        test: {
          name: 'unit',
          // DV-18: future Playwright *.spec files must not run in jsdom. Keep this on the
          // unit project: Vite concatenates inherited includes into the focused TZ projects.
          include: ['**/*.test.{ts,tsx}'],
          exclude: [...configDefaults.exclude, '.next/**', ...dateTests],
        },
      },
      ...['America/Los_Angeles', 'America/Sao_Paulo', 'Asia/Tokyo'].map((timeZone) => ({
        extends: true as const,
        test: {
          name: `dates:${timeZone}`,
          pool: 'forks' as const,
          include: dateTests,
          env: { TZ: timeZone },
          provide: { timeZone },
        },
      })),
    ],
    // TESTING §7: `npm run test:cov`. Every source file counts, imported by a test or not.
    coverage: {
      provider: 'v8',
      include: ['app/**/*.{ts,tsx}', 'lib/**/*.{ts,tsx}', 'i18n/**/*.{ts,tsx}', 'proxy.ts'],
      exclude: ['**/*.test.{ts,tsx}', '**/*.d.ts'],
      reporter: ['text-summary', 'text', 'lcov'],
      thresholds: {
        // TESTING §7: the 80% target (#57), reached; the threshold never goes down.
        lines: 80,
        branches: 80,
      },
    },
  },
});
