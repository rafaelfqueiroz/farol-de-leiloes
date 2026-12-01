// Maintenance windows for tests (SPEC-003 BR-003-03). Instants are UTC; the comments say the
// Brasília wall clock the banner must show.
import type { MaintenanceSnapshot, MaintenanceWindowView } from '@/lib/maintenance';

export function maintenanceWindow(
  over: Partial<MaintenanceWindowView> = {},
): MaintenanceWindowView {
  return {
    id: '64b7f0000000000000000a01',
    // Saturday 21/11/2026, 02:00 to 04:00 in Brasília
    startsAt: '2026-11-21T05:00:00.000Z',
    endsAt: '2026-11-21T07:00:00.000Z',
    announcedInTime: true,
    inProgress: false,
    ...over,
  };
}

/** Saturday 05/12/2026 23:00 to Sunday 06/12/2026 01:00 in Brasília. */
export const OVERNIGHT = maintenanceWindow({
  id: '64b7f0000000000000000a02',
  startsAt: '2026-12-06T02:00:00.000Z',
  endsAt: '2026-12-06T04:00:00.000Z',
});

export function maintenanceSnapshot(
  windows: MaintenanceWindowView[],
  // 18/11/2026 12:00 in Brasília
  checkedAt = '2026-11-18T15:00:00.000Z',
): MaintenanceSnapshot {
  return { windows, checkedAt };
}
