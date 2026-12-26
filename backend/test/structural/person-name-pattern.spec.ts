// BR-001-25: what counts as a visible character in a name is written twice, in the API and in the
// sign-up form; the two packages share no code, so this holds the copies equal.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..', '..', '..');

const patternIn = (path: string): string | undefined =>
  /const VISIBLE_CHARACTER =\s*(\S+);/.exec(readFileSync(join(ROOT, path), 'utf8'))?.[1];

describe('the visible-character pattern of a name (BR-001-25)', () => {
  it('is the same in the API and in the sign-up form', () => {
    const api = patternIn('backend/src/users/domain/person-name.ts');

    expect(api).toBeDefined();
    expect(patternIn('frontend/lib/forms/register-form.ts')).toBe(api);
  });
});
