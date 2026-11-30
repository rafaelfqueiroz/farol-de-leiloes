// SPEC-009 (#9) AR-27 / AR-29: the indexes migration 0014 builds in production are exactly the ones the
// schemas declare, so autoIndex (where it runs) and the migration never disagree.
import { describe, expect, it } from 'vitest';
import type { Schema } from 'mongoose';
import {
  ACCOUNT_STATUS_EVENTS_INDEXES,
  ACCOUNT_STATUS_REASONS_INDEXES,
} from '../../migrations/0014-account-status-events-indexes.migration.js';
import { AccountStatusEventSchema } from './account-status-event.schema.js';
import { AccountStatusReasonSchema } from './account-status-reason.schema.js';

describe('the indexes mirror the schema (no drift)', () => {
  const declared = (schema: Schema) =>
    schema.indexes().map(([key, options]) => ({
      key,
      ...(options['name'] ? { name: options['name'] as string } : {}),
      ...(options['unique'] ? { unique: true } : {}),
    }));

  it('accountStatusEvents', () => {
    expect(declared(AccountStatusEventSchema)).toEqual(ACCOUNT_STATUS_EVENTS_INDEXES);
  });

  it('accountStatusReasons: one text per entry, and by account', () => {
    expect(declared(AccountStatusReasonSchema)).toEqual(ACCOUNT_STATUS_REASONS_INDEXES);
  });
});
