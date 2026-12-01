import { describe, expect, it } from 'vitest';
import {
  brasiliaDay,
  maintenanceSnapshotSchema,
  toMaintenanceSnapshot,
  upcomingMaintenanceSchema,
} from './maintenance';

// SPEC-003 BR-003-03: what the banner is given.
const NOW = new Date('2026-11-21T06:00:00.000Z');
const item = (id: string, startsAt: string, endsAt: string, announcedInTime = true) => ({
  id,
  startsAt,
  endsAt,
  announcedInTime,
  message: 'texto do administrador',
});

describe('toMaintenanceSnapshot', () => {
  it('drops ended windows, marks the one under way and puts the soonest first', () => {
    const snapshot = toMaintenanceSnapshot(
      upcomingMaintenanceSchema.parse({
        items: [
          item('later', '2026-11-25T05:00:00.000Z', '2026-11-25T07:00:00.000Z', false),
          item('over', '2026-11-20T05:00:00.000Z', '2026-11-20T07:00:00.000Z'),
          item('ends-now', '2026-11-21T04:00:00.000Z', '2026-11-21T06:00:00.000Z'),
          item('starts-now', '2026-11-21T06:00:00.000Z', '2026-11-21T07:00:00.000Z'),
        ],
      }),
      NOW,
    );

    expect(snapshot.checkedAt).toBe(NOW.toISOString());
    expect(snapshot.windows).toEqual([
      {
        id: 'starts-now',
        startsAt: '2026-11-21T06:00:00.000Z',
        endsAt: '2026-11-21T07:00:00.000Z',
        announcedInTime: true,
        inProgress: true,
      },
      {
        id: 'later',
        startsAt: '2026-11-25T05:00:00.000Z',
        endsAt: '2026-11-25T07:00:00.000Z',
        announcedInTime: false,
        inProgress: false,
      },
    ]);
    expect(maintenanceSnapshotSchema.safeParse(snapshot).success).toBe(true);
  });

  it.each([
    ['no list', {}],
    ['a date without a zone', { items: [item('a', '2026-11-21T05:00', '2026-11-21T07:00')] }],
    ['no notice flag', { items: [{ id: 'a', startsAt: NOW, endsAt: NOW }] }],
  ])('refuses an answer with %s', (_label, body) => {
    expect(upcomingMaintenanceSchema.safeParse(body).success).toBe(false);
  });
});

describe('brasiliaDay (BR-003-26)', () => {
  it('is the Brasília calendar day, not the UTC one', () => {
    expect(brasiliaDay('2026-11-22T02:59:00.000Z')).toBe('2026-11-21');
    expect(brasiliaDay('2026-11-22T03:00:00.000Z')).toBe('2026-11-22');
  });
});
