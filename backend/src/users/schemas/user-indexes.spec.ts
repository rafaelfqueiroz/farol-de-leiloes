// SPEC-010 (#10) BR-010-15, AR-27 / AR-29: the purge job's scan index that migration 0009 builds in
// production is the one the user schema declares, so autoIndex (where it runs) and the migration never
// disagree.
import { describe, expect, it } from 'vitest';
import { PRIVACY_RIGHTS_INDEXES } from '../../migrations/0009-privacy-rights-indexes.migration.js';
import { UserSchema } from './user.schema.js';

describe('the users index of migration 0009 mirrors the schema (no drift)', () => {
  it('declares { status, closedAt } next to the fields, and the older indexes stay as they were', () => {
    const declared = UserSchema.indexes().map(([key]) => JSON.stringify(key));

    expect(declared).toContain(JSON.stringify({ status: 1, closedAt: 1 }));
    expect(declared).toContain(
      JSON.stringify({ status: 1, lastPurgeAttemptAt: 1, purgeAttempts: 1, closedAt: 1 }),
    );
    expect(declared).toContain(JSON.stringify({ residueSweepDueAt: 1 }));
    expect(PRIVACY_RIGHTS_INDEXES['users']).toEqual([
      { key: { status: 1, closedAt: 1 } },
      { key: { status: 1, lastPurgeAttemptAt: 1, purgeAttempts: 1, closedAt: 1 } },
      { key: { residueSweepDueAt: 1 }, sparse: true },
    ]);
    // The sparse flag is part of the index: the schema declares the same option.
    const sweep = UserSchema.indexes().find(([key]) => 'residueSweepDueAt' in key);
    expect(sweep?.[1]).toMatchObject({ sparse: true });
    // The old per-person plan fields have no index of their own any more.
    expect(declared).not.toContain(JSON.stringify({ role: 1 }));
  });
});

// AR-28: still declared for the values stored before plans moved to the office (BR-012-06): the
// export shows the four and the purge erases all but `role`. Nothing else: no default writes them,
// no rule constrains them, no index is built.
describe('the old per-person plan fields of the user schema (AR-28)', () => {
  it.each(['role', 'subscriptionStatus', 'stripeCustomerId', 'stripeSubscriptionId'])(
    '%s is optional, with no default, list of values or index',
    (field) => {
      const path = UserSchema.path(field);

      expect(path).toBeDefined();
      expect(path.options['required'] ?? false).toBe(false);
      for (const option of ['default', 'enum', 'index', 'unique', 'sparse']) {
        expect(path.options[option], option).toBeUndefined();
      }
      expect(UserSchema.indexes().flatMap(([key]) => Object.keys(key))).not.toContain(field);
    },
  );
});
