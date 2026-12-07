// AR-28 / DV-33, #280: how a run of `npm run migrate` tells the deploy job that it applied a
// contract migration. `run.ts` writes one line per contract migration to stdout, on a line of its
// own and right after the migration is recorded; `deploy/release.sh` matches exactly this line
// (anchored, so a log line that merely contains it does not count) and keeps the ids next to the
// release. The line carries a migration id only: no data (SC-15).

/** The word that starts the line; `deploy/release.sh` greps for the same one (structural test). */
export const CONTRACT_MARKER = 'FAROL_CONTRACT_APPLIED';

/** `FAROL_CONTRACT_APPLIED 0019-spec-007-contract`, newline included. */
export function contractMarkerLine(migrationId: string): string {
  return `${CONTRACT_MARKER} ${migrationId}\n`;
}

/**
 * What `run.ts` hands the runner as `onContractApplied`: the marker line, on stdout (the stream
 * the deploy job reads), as soon as the migration is recorded.
 */
export function reportContractApplied(migrationId: string): void {
  process.stdout.write(contractMarkerLine(migrationId));
}
