// SPEC-007 BR-007-09 / BR-007-11, AR-05: how a saved filter's name is stored and compared. Pure: no
// framework, no database. The name is kept trimmed; `nameKey` is the trimmed name lower-cased in
// pt-BR, and the database refuses a second filter of the same user with the same key, so "Natal
// casas" and "natal casas " are one name. Migration 0016 carries its own copy of these two rules
// (a migration keeps doing what it did when it was written); saved-filter-name.spec.ts holds the
// two equal.

/** The longest name a user may give (CreateSavedFilterDto). */
export const MAX_SAVED_FILTER_NAME_LENGTH = 100;

/** The comparison key of a name: trimmed, lower-cased in pt-BR. */
export function savedFilterNameKey(name: string): string {
  return name.trim().toLocaleLowerCase('pt-BR');
}

export interface StoredName {
  /** As the user will see it: trimmed. */
  readonly name: string;
  /** What uniqueness compares. */
  readonly nameKey: string;
}

/** The trimmed name and its key. Throws a TypeError for anything that is not a string (SC-10). */
export function storedSavedFilterName(raw: string): StoredName {
  if (typeof raw !== 'string') throw new TypeError('A saved filter name is a string (SC-10)');
  const name = raw.trim();
  return { name, nameKey: savedFilterNameKey(name) };
}

/**
 * The first free name for `name` among `takenKeys`: `name` itself, else `name (2)`, `name (3)`...
 * (BR-007-09, the migration's way out of existing collisions). The base is cut so the suffixed
 * name still fits MAX_SAVED_FILTER_NAME_LENGTH.
 */
export function uniqueSavedFilterName(name: string, takenKeys: ReadonlySet<string>): StoredName {
  const trimmed = name.trim();
  if (!takenKeys.has(savedFilterNameKey(trimmed))) {
    return { name: trimmed, nameKey: savedFilterNameKey(trimmed) };
  }
  for (let n = 2; ; n++) {
    const suffix = ` (${n})`;
    const candidate = `${trimmed.slice(0, MAX_SAVED_FILTER_NAME_LENGTH - suffix.length).trimEnd()}${suffix}`;
    const key = savedFilterNameKey(candidate);
    if (!takenKeys.has(key)) return { name: candidate, nameKey: key };
  }
}

/** The lowest slot of 1..max that `held` does not occupy, or null when every one is taken. */
export function lowestFreeSlot(held: readonly number[], max: number): number | null {
  const taken = new Set(held);
  for (let slot = 1; slot <= max; slot++) {
    if (!taken.has(slot)) return slot;
  }
  return null;
}
