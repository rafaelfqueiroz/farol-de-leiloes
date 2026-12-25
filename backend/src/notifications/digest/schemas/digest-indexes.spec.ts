// SPEC-008 AR-27 / AR-29: the indexes migration 0022 builds in production are exactly the ones the
// schemas declare, and both new collections say what they hold (AR-16).
import { describe, expect, it } from 'vitest';
import type { Schema } from 'mongoose';
import { isolationMarkOf } from '../../../access/isolation-mark.js';
import { DIGEST_INDEXES } from '../../../migrations/0022-digest-indexes.migration.js';
import { DigestDeliverySchema } from './digest-delivery.schema.js';
import { DigestRunSchema } from './digest-run.schema.js';

const declared = (schema: Schema) =>
  schema.indexes().map(([key, options]) => ({
    key,
    ...(options['unique'] ? { unique: true } : {}),
  }));

describe('the digest indexes mirror migration 0022 (no drift)', () => {
  it('digestdeliveries: one row per account (BR-008-23) and the day’s pending ones', () => {
    expect(declared(DigestDeliverySchema)).toEqual(DIGEST_INDEXES['digestdeliveries']);
    expect(declared(DigestDeliverySchema)).toContainEqual({ key: { userId: 1 }, unique: true });
  });

  it('digestruns: one run a day and kind', () => {
    expect(declared(DigestRunSchema)).toEqual(DIGEST_INDEXES['digestruns']);
  });

  it('a delivery is the account’s own data; a run holds no account data', () => {
    expect(isolationMarkOf(DigestDeliverySchema)?.kind).toBe('account');
    expect(isolationMarkOf(DigestRunSchema)?.kind).toBe('public');
  });
});
