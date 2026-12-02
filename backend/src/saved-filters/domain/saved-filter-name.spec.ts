// SPEC-007 BR-007-09: how a saved filter's name is stored and compared; and that migration 0016's
// own copy of the rule gives the same names (a migration never imports app code).
import { describe, expect, it } from 'vitest';
import { planBackfill } from '../../migrations/0016-saved-filter-names.migration.js';
import {
  lowestFreeSlot,
  MAX_SAVED_FILTER_NAME_LENGTH,
  savedFilterNameKey,
  storedSavedFilterName,
  uniqueSavedFilterName,
} from './saved-filter-name.js';

describe('storedSavedFilterName', () => {
  it('stores the trimmed name and keys it trimmed and lower-cased in pt-BR', () => {
    expect(storedSavedFilterName('  Natal Casas ')).toEqual({
      name: 'Natal Casas',
      nameKey: 'natal casas',
    });
  });

  it('makes "Natal casas" and "natal casas " one name', () => {
    expect(storedSavedFilterName('Natal casas').nameKey).toBe(
      storedSavedFilterName('natal casas ').nameKey,
    );
  });

  it('lower-cases accented capitals', () => {
    expect(savedFilterNameKey('SÃO PAULO ÁREA')).toBe('são paulo área');
  });

  it('refuses what is not text (SC-10)', () => {
    expect(() => storedSavedFilterName({ $gt: '' } as unknown as string)).toThrow(TypeError);
  });
});

describe('uniqueSavedFilterName', () => {
  it('keeps a free name, trimmed', () => {
    expect(uniqueSavedFilterName(' Casas ', new Set())).toEqual({
      name: 'Casas',
      nameKey: 'casas',
    });
  });

  it('suffixes " (2)", " (3)"... to the first free one', () => {
    const taken = new Set(['casas', 'casas (2)']);

    expect(uniqueSavedFilterName('Casas', taken).name).toBe('Casas (3)');
  });

  it('cuts the base so the suffixed name still fits', () => {
    const long = 'x'.repeat(MAX_SAVED_FILTER_NAME_LENGTH);

    const result = uniqueSavedFilterName(long, new Set([long]));

    expect(result.name).toHaveLength(MAX_SAVED_FILTER_NAME_LENGTH);
    expect(result.name.endsWith(' (2)')).toBe(true);
  });
});

describe('lowestFreeSlot', () => {
  it('takes the lowest place nobody holds, within 1..max', () => {
    expect(lowestFreeSlot([], 3)).toBe(1);
    expect(lowestFreeSlot([1, 3], 3)).toBe(2);
    expect(lowestFreeSlot([1, 2], 3)).toBe(3);
  });

  it('is null when every place is held, or max is 0', () => {
    expect(lowestFreeSlot([1, 2, 3], 3)).toBeNull();
    expect(lowestFreeSlot([], 0)).toBeNull();
  });

  it('ignores a held place above max (a limit lowered since)', () => {
    expect(lowestFreeSlot([7, 9], 2)).toBe(1);
  });
});

describe('migration 0016 keeps the same rule', () => {
  it('gives the names the app would give the same collisions', () => {
    const names = ['Casas', 'casas ', 'CASAS'];
    const plan = planBackfill(names.map((name, i) => ({ _id: i, name })));
    const taken = new Set<string>();
    const app = names.map((name) => {
      const stored = uniqueSavedFilterName(name, taken);
      taken.add(stored.nameKey);
      return stored.name;
    });

    const migrated = names.map((name, i) => plan.find((s) => s._id === i)?.set.name ?? name.trim());
    expect(migrated).toEqual(app);
  });
});
