// AR-28 / DV-33, #280: the line the deploy job reads is exactly one marker word, one space and
// the migration id, so release.sh can match it anchored, and it goes to stdout (the stream the
// migrate step's output is read from), never stderr.
import { readFileSync } from 'fs';
import { join } from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONTRACT_MARKER, contractMarkerLine, reportContractApplied } from './contract-marker.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('contractMarkerLine', () => {
  it('is the marker word, a space, the id and a newline', () => {
    expect(contractMarkerLine('0019-spec-007-contract')).toBe(
      'FAROL_CONTRACT_APPLIED 0019-spec-007-contract\n',
    );
    expect(CONTRACT_MARKER).toBe('FAROL_CONTRACT_APPLIED');
  });
});

describe('reportContractApplied', () => {
  it('writes the marker line to stdout, and nothing to stderr', () => {
    const out = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    reportContractApplied('0019-spec-007-contract');
    expect(out).toHaveBeenCalledExactlyOnceWith('FAROL_CONTRACT_APPLIED 0019-spec-007-contract\n');
    expect(err).not.toHaveBeenCalled();
  });
});

describe('migrate entry point (run.ts)', () => {
  const source = readFileSync(join(import.meta.dirname, 'run.ts'), 'utf8');

  it('hands reportContractApplied to the runner', () => {
    expect(source).toMatch(
      /import \{[^}]*reportContractApplied[^}]*\} from '\.\/contract-marker\.js'/,
    );
    expect(source).toMatch(/new Logger\('Migrations'\),\s*reportContractApplied,?\s*\)/);
  });
});
