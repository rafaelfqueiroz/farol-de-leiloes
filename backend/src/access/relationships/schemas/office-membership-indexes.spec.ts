// SPEC-011 AR-27 / AR-29: the indexes migration 0023 builds in production for `officeMemberships` are
// exactly the ones the schema declares (no drift), options included.
import { describe, expect, it } from 'vitest';
import { OFFICE_INDEXES } from '../../../migrations/0023-office-indexes.migration.js';
import { OfficeMembershipSchema } from './office-membership.schema.js';

describe('the membership indexes mirror migration 0023 (no drift)', () => {
  const declared = OfficeMembershipSchema.indexes().map(([key, options]) => ({ key, ...options }));

  it('officeMemberships: the same keys, names, uniqueness and partial filters', () => {
    expect(declared).toEqual(OFFICE_INDEXES['officeMemberships']);
  });

  it('AR-11: every compound index starts with the owner', () => {
    const compound = declared
      .map(({ key }) => Object.keys(key))
      .filter((fields) => fields.length > 1);

    expect(compound.map((fields) => fields.slice(0, 2))).toEqual(
      compound.map(() => ['ownerType', 'ownerId']),
    );
  });
});
