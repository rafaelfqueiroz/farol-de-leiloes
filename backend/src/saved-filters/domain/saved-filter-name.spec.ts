// SPEC-007 BR-007-09: how a saved filter's name is stored and compared; and that migration 0016's
// own copy of the key and trim rule stores the same names (a migration never imports app code).
import { describe, expect, it } from 'vitest';
import { planBackfill } from '../../migrations/0016-saved-filter-names.migration.js';
import { lowestFreeSlot, savedFilterNameKey, storedSavedFilterName } from './saved-filter-name.js';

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

describe('migration 0016 keeps the same key and trim rule', () => {
  it('stores the trimmed name and the key the app stores, for names that do not collide', () => {
    const names = ['  Natal Casas ', 'SÃO PAULO ÁREA', 'Recife  '];
    const plan = planBackfill(names.map((name, i) => ({ _id: i, name })));

    names.forEach((name, i) => {
      const app = storedSavedFilterName(name);
      const step = plan.find((s) => s._id === i);
      expect(step?.set.name ?? name.trim()).toBe(app.name);
      expect(step?.set.nameKey).toBe(app.nameKey);
    });
  });
});
