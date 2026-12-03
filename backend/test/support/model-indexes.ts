// AR-15 / DV-34: in production a migration builds the unique indexes before the release serves.
// In a test, Mongoose builds them in the background (autoIndex), so a spec that asserts a
// duplicate or a limit refused BY an index must wait for them first, or it races the build (#242).
export async function waitForIndexes(...models: { init(): Promise<unknown> }[]): Promise<void> {
  for (const model of models) {
    await model.init();
  }
}
