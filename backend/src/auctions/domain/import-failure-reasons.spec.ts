// SPEC-004 BR-004-27, SC-15: the closed list of the failure codes the import records. The pt-BR
// text of each is the frontend's (frontend/test/structural/import-catalogue.test.ts reads the list
// and fails the build for a code without one).
import { describe, expect, it } from 'vitest';
import { SweepAbortedError } from '../importer/list-applier.service.js';
import { jobErrorCode } from '../../common/services/job-error-code.js';
import { ALL_REASONS_LISTED, IMPORT_FAILURE_REASONS } from './import-failure-reasons.js';
import {
  APPLY_FAILED,
  LIST_BLOCKED,
  LIST_UNREACHABLE,
  NO_ATTEMPT,
  NO_NEW_LIST_CODE,
} from './import-schedule.js';

describe('IMPORT_FAILURE_REASONS', () => {
  it('lists each code once', () => {
    expect(new Set(IMPORT_FAILURE_REASONS).size).toBe(IMPORT_FAILURE_REASONS.length);
    expect(ALL_REASONS_LISTED).toBe(true);
  });

  it('holds the codes the schedule decides a day with', () => {
    for (const code of [
      APPLY_FAILED,
      LIST_BLOCKED,
      LIST_UNREACHABLE,
      NO_ATTEMPT,
      NO_NEW_LIST_CODE,
    ]) {
      expect(IMPORT_FAILURE_REASONS).toContain(code);
    }
  });

  it('holds the code a refused sweep is recorded with, and the one of an unreadable error', () => {
    expect(IMPORT_FAILURE_REASONS).toContain(jobErrorCode(new SweepAbortedError('x')));
    expect(IMPORT_FAILURE_REASONS).toContain(jobErrorCode('not an error'));
  });
});
