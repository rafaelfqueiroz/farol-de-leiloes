// AR-28 / DV-33, #280: the line the deploy job reads is exactly one marker word, one space and
// the migration id, so release.sh can match it anchored.
import { describe, expect, it } from 'vitest';
import { CONTRACT_MARKER, contractMarkerLine } from './contract-marker.js';

describe('contractMarkerLine', () => {
  it('is the marker word, a space, the id and a newline', () => {
    expect(contractMarkerLine('0019-spec-007-contract')).toBe(
      'FAROL_CONTRACT_APPLIED 0019-spec-007-contract\n',
    );
    expect(CONTRACT_MARKER).toBe('FAROL_CONTRACT_APPLIED');
  });
});
