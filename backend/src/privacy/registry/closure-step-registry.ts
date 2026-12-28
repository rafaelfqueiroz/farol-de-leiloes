// SPEC-010 BR-010-13, BR-010-14, AR-54: what the two registries of an account closure share. Its steps
// register themselves when their module is built (`register(this)` in the constructor, as the
// personal-data providers do), so the platform names no feature module. Dependency-free.

/** SC-15: a name may go into logs. */
const STEP_NAME = /^[A-Za-z0-9-]+$/;

export abstract class ClosureStepRegistry<T extends { readonly name: string }> {
  private readonly registered: T[] = [];

  protected constructor(private readonly kind: 'hook' | 'guard') {}

  /** Adds a step. A bad or taken name is a programming error, found at boot. */
  register(step: T): void {
    if (!STEP_NAME.test(step.name)) {
      throw new Error(
        `Account closure ${this.kind} name "${step.name}" is not letters, digits and dashes`,
      );
    }
    if (this.registered.some((existing) => existing.name === step.name)) {
      throw new Error(`Account closure ${this.kind} "${step.name}" is already registered`);
    }
    this.registered.push(step);
  }

  /** In the order of registration. */
  protected steps(): readonly T[] {
    return [...this.registered];
  }
}
