// SC-10: the refresh is an update pipeline, which Mongoose does not cast, so
// every value it carries must already be a stored BSON type, wrapped in `$literal` so that a
// string starting with `$` (a title) is never read as a field path.
import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { refreshPipeline } from './list-applier.repository.js';

const READ = new Date('2026-03-01T12:00:00.000Z');

/** The document fields and system variables the pipeline reads itself (never a request value). */
const READS = new Set([
  '$phases',
  '$currentPhase',
  '$rounds',
  '$detailsCollectedAt',
  '$paymentMethods',
  '$expenseRules',
  '$occupancy',
  '$detailsBaseline',
  '$currentRoundLabel',
  '$fulfilled',
  '$$REMOVE',
]);

/** Every string value that starts with `$` and is NOT inside a `$literal`, however deep. */
function stringsOutsideLiterals(node: unknown, out: string[] = []): string[] {
  if (typeof node === 'string') {
    if (node.startsWith('$')) out.push(node);
  } else if (Array.isArray(node)) {
    for (const item of node) stringsOutsideLiterals(item, out);
  } else if (typeof node === 'object' && node !== null) {
    if (Object.getPrototypeOf(node) !== Object.prototype) return out; // Date, ObjectId, Decimal128
    for (const [key, value] of Object.entries(node)) {
      if (key !== '$literal') stringsOutsideLiterals(value, out);
    }
  }
  return out;
}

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

  it('puts no `$`-string of a list value outside a $literal, whatever the title, the city or the street say', () => {
    const hostile = {
      ...set,
      title: '$title',
      address: { city: '$NATAL', state: 'RN', street: '$$REMOVE', neighborhood: '$set' },
    };

    const pipeline = refreshPipeline(hostile, READ);
    const outside = stringsOutsideLiterals(pipeline);

    // Outside a $literal the pipeline holds only the paths it reads itself ...
    expect(outside.filter((text) => !READS.has(text))).toEqual([]);
    // ... and every hostile value is inside one, whole.
    const stage = pipeline[0]?.['$set'] as Record<string, unknown>;
    expect(stage['title']).toEqual({ $literal: '$title' });
    expect(stage['address']).toEqual({ $literal: hostile.address });
  });

  it('guards the drop with the collection date that was read, never the list fields', () => {
    const stage = refreshPipeline(set, READ)[0]?.['$set'] as Record<string, unknown>;

    expect(JSON.stringify(stage['rounds'])).toContain(READ.toISOString());
    expect(stage['title']).toEqual({ $literal: '$title' }); // unconditional
    expect(JSON.stringify(stage['listSeenAt'])).not.toContain('$cond');
  });
});
