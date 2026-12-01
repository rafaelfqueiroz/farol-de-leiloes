// SC-10, SC-33 review P3-6: the refresh is an update pipeline, which Mongoose does not cast, so
// every value it carries must already be a stored BSON type, wrapped in `$literal` so that a
// string starting with `$` (a title) is never read as a field path.
import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { refreshPipeline } from './list-applier.repository.js';

const READ = new Date('2026-03-01T12:00:00.000Z');

function isStoredType(value: unknown): boolean {
  if (value === null || ['string', 'boolean'].includes(typeof value)) return true;
  if (value instanceof Date || value instanceof Types.ObjectId) return true;
  if (value instanceof Types.Decimal128) return true;
  if (Array.isArray(value)) return value.every(isStoredType);
  if (typeof value === 'object') return Object.values(value as object).every(isStoredType);
  return false; // a number (money?), undefined, a function: not a stored type
}

describe('refreshPipeline', () => {
  const set = {
    lastSeenRunId: new Types.ObjectId(),
    listSeenAt: READ,
    title: '$title',
    appraisalPrice: Types.Decimal128.fromString('200000'),
    address: { city: 'NATAL', state: 'RN' },
    detailsCollectedAt: null,
    fulfilled: false,
    currentRoundLabel: null,
  };

  it('is one $set stage, with every list value a stored type wrapped in $literal', () => {
    const stages = refreshPipeline(set, READ);

    expect(stages).toHaveLength(1);
    const stage = stages[0]?.['$set'] as Record<string, { $literal?: unknown }>;
    for (const field of ['lastSeenRunId', 'listSeenAt', 'title', 'appraisalPrice', 'address']) {
      expect(Object.keys(stage[field] ?? {}), field).toEqual(['$literal']);
      expect(isStoredType(stage[field]?.$literal), field).toBe(true);
    }
    expect(stage['title']).toEqual({ $literal: '$title' });
  });

  it('refuses nothing silently: a number for money is not a stored type (the guard of this spec)', () => {
    expect(isStoredType(150000)).toBe(false);
  });

  it('guards the drop with the collection date that was read, never the list fields', () => {
    const stage = refreshPipeline(set, READ)[0]?.['$set'] as Record<string, unknown>;

    expect(JSON.stringify(stage['rounds'])).toContain(READ.toISOString());
    expect(stage['title']).toEqual({ $literal: '$title' }); // unconditional
    expect(JSON.stringify(stage['listSeenAt'])).not.toContain('$cond');
  });
});
