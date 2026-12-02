// @vitest-environment node
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// SPEC-005 BR-005-01: /search is PUBLIC, and publicness is ONE switch: the folder it lives in
// (DESIGN.md §6, like /plans). `(shell)/search` is public (the guest top bar);
// `(shell)/(authenticated)/search` would be private. Exactly one of the two exists, so the page can
// never be both (or neither); the favourites stay signed-in only.
const app = resolve(import.meta.dirname, '../../app');
const page = (...parts: string[]) => existsSync(resolve(app, ...parts, 'page.tsx'));

describe('where the search page lives (DESIGN.md §6)', () => {
  it('has the search page in exactly one place: the public (shell) group', () => {
    expect(page('(shell)', 'search')).toBe(true);
    expect(page('(shell)', '(authenticated)', 'search')).toBe(false);
  });

  it('keeps the favourites behind the authentication guard', () => {
    expect(page('(shell)', '(authenticated)', 'favorites')).toBe(true);
    expect(page('(shell)', 'favorites')).toBe(false);
  });
});
