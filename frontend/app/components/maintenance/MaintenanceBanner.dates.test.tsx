import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { maintenanceSnapshot, maintenanceWindow } from '@/test/maintenance-fixtures';
import { renderWithProviders } from '@/test/render';
import MaintenanceBanner from './MaintenanceBanner';

// BR-003-23, BR-003-28, AR-23, TS-11: the same words whatever the device's zone (this file runs
// under America/Los_Angeles, America/Sao_Paulo and Asia/Tokyo, vitest.config.ts).
beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise(() => undefined)),
  );
});

function textFor(startsAt: string, endsAt: string): string {
  renderWithProviders(
    <MaintenanceBanner initial={maintenanceSnapshot([maintenanceWindow({ startsAt, endsAt })])} />,
  );
  return (screen.getByRole('status').textContent ?? '')
    .replace('Manutenção programada', '')
    .replace(' O sistema pode ficar indisponível neste período.', '');
}

describe('MaintenanceBanner — Brasília time', () => {
  it.each([
    [
      'a UTC day that is still the evening before in Brasília',
      '2026-11-22T01:00:00.000Z',
      '2026-11-22T02:00:00.000Z',
      'sáb., 21/11/2026 das 22:00 às 23:00 (horário de Brasília).',
    ],
    [
      'a window over Brasília midnight on one UTC day',
      '2026-11-22T02:00:00.000Z',
      '2026-11-22T04:00:00.000Z',
      'De sáb., 21/11/2026, 23:00 até dom., 22/11/2026, 01:00 (horário de Brasília).',
    ],
    [
      'the turn of the year',
      '2027-01-01T02:30:00.000Z',
      '2027-01-01T03:30:00.000Z',
      'De qui., 31/12/2026, 23:30 até sex., 01/01/2027, 00:30 (horário de Brasília).',
    ],
    [
      // Brazil has had no daylight saving since 2019: the first Sunday of November, when it
      // used to start, is at -03:00 like any other day
      'the old start of daylight saving, with no shift',
      '2026-11-01T02:30:00.000Z',
      '2026-11-01T04:30:00.000Z',
      'De sáb., 31/10/2026, 23:30 até dom., 01/11/2026, 01:30 (horário de Brasília).',
    ],
    [
      // the same rules still apply to a date when it was in force (-02:00), with no code change
      'a date when daylight saving was in force',
      '2019-01-12T04:00:00.000Z',
      '2019-01-12T06:00:00.000Z',
      'sáb., 12/01/2019 das 02:00 às 04:00 (horário de Brasília).',
    ],
  ])('shows %s', (_label, startsAt, endsAt, expected) => {
    expect(textFor(startsAt, endsAt)).toBe(expected);
  });

  it('marks every date and time up as <time> with its instant', () => {
    textFor('2026-11-21T05:00:00.000Z', '2026-11-21T07:00:00.000Z');

    expect(
      Array.from(screen.getByRole('status').querySelectorAll('time'), (element) => [
        element.textContent,
        element.getAttribute('datetime'),
      ]),
    ).toEqual([
      ['21/11/2026', '2026-11-21T05:00:00.000Z'],
      ['02:00', '2026-11-21T05:00:00.000Z'],
      ['04:00', '2026-11-21T07:00:00.000Z'],
    ]);
  });
});
