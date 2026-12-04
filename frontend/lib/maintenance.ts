// SPEC-003 BR-003-03: the maintenance windows announced inside the product, as the frontend reads
// them. Safe for both sides: pure schemas and functions, no environment and no fetch.
//
// Which window is in progress is decided where the snapshot is built, on the server, so a device
// with a wrong clock or another zone cannot change what the banner says (BR-003-23).
// SPEC-003 #145: `zod/mini` keeps the full zod build out of every page's first load.
import { z } from 'zod/mini';
import { instantToWallClock, wallClockToCalendar } from '@/lib/dates';

const instant = z.iso.datetime({ offset: true });

/**
 * `GET /api/maintenance/upcoming` of the backend. The announcement text (`message`) is not read:
 * the approved banner (#3, DS-30) words every notice from the catalogue.
 */
export const upcomingMaintenanceSchema = z.object({
  items: z.array(
    z.object({
      id: z.string().check(z.minLength(1)),
      startsAt: instant,
      endsAt: instant,
      announcedInTime: z.boolean(),
    }),
  ),
});

/** What the banner shows: also the answer of the BFF's `GET /api/maintenance/upcoming`. */
export const maintenanceSnapshotSchema = z.object({
  windows: z.array(
    z.object({
      id: z.string().check(z.minLength(1)),
      startsAt: instant,
      endsAt: instant,
      /** BR-003-03: announced at least 48 h ahead; only then is it called "programada". */
      announcedInTime: z.boolean(),
      inProgress: z.boolean(),
    }),
  ),
  /** The server's clock when the windows were read. */
  checkedAt: instant,
});

export type MaintenanceSnapshot = z.infer<typeof maintenanceSnapshotSchema>;
export type MaintenanceWindowView = MaintenanceSnapshot['windows'][number];

/** The windows still to come or under way at `now`, soonest first. */
export function toMaintenanceSnapshot(
  { items }: z.infer<typeof upcomingMaintenanceSchema>,
  now: Date,
): MaintenanceSnapshot {
  const at = now.getTime();
  return {
    windows: items
      .filter((item) => Date.parse(item.endsAt) > at)
      .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
      .map(({ id, startsAt, endsAt, announcedInTime }) => ({
        id,
        startsAt,
        endsAt,
        announcedInTime,
        inProgress: Date.parse(startsAt) <= at,
      })),
    checkedAt: now.toISOString(),
  };
}

/** BR-003-03: "programada" only when every window named was announced 48 h or more ahead. */
export const kindOf = (windows: MaintenanceWindowView[]) =>
  windows.every((window) => window.announcedInTime) ? 'scheduled' : 'expected';

/** Windows under way together end when the last of them does; at least one is given. */
export const latestEnd = (windows: MaintenanceWindowView[]) =>
  windows.reduce((latest, window) =>
    Date.parse(window.endsAt) > Date.parse(latest.endsAt) ? window : latest,
  ).endsAt;

/** The Brasília calendar day (`YYYY-MM-DD`) an instant falls on (AR-23, BR-003-26). */
export function brasiliaDay(value: string): string {
  return wallClockToCalendar(instantToWallClock(value));
}
