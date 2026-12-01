import { describe, expect, it } from 'vitest';
import { safeNextPath, withNext } from './safe-redirect';

describe('safeNextPath', () => {
  // URLSearchParams writes `*` unescaped, so a filter value can carry one; in a query it cannot
  // change where the browser goes, in the path it stays refused
  it('accepts * in the query only', () => {
    expect(safeNextPath('/search?q=a*b')).toBe('/search?q=a*b');
    expect(safeNextPath('/se*arch')).toBeNull();
    expect(safeNextPath('/search/*?q=a')).toBeNull();
  });

  it.each(['/plans', '/search?view=favorites', '/office/plan', '/', '/plans/'])(
    'follows %s',
    (path) => {
      expect(safeNextPath(path)).toBe(path);
    },
  );

  it.each([
    null,
    '',
    'plans',
    '//evil.example',
    '//evil',
    '/\\evil.example',
    '/\\evil',
    '/\t/evil',
    '/plans\n',
    '/plans\r\n',
    '/ /evil',
    '/ plans',
    '/@evil',
    '/%2f%2fevil',
    '/%2F%2Fevil',
    '/%5cevil',
    '/plans%0d%0a',
    'https://evil.example/plans',
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'data:text/html,x',
    '/plans#x',
    '/api',
    '/api/',
    '/api/auth/logout',
    '/API/auth/logout',
    '/api?x=1',
    '/../etc/passwd',
    '/plans/../api/auth/logout',
    '/./api/auth/logout',
    '/./api/search?x=1',
    '/.//evil.example',
    '/a/./b',
    '/a//b',
    `/${'a'.repeat(200)}`,
    `/search?q=${'a'.repeat(1000)}`,
    '/search?city=S%C3%A3o%2F%2Fevil#x',
    '/%2F%2Fevil',
    '/search/%2e%2e/api',
    '/pl%61ns',
    '/search%3Fx=1',
    '/%2E%2E/x',
    '//evil?x=1',
    '/\\evil?x=1',
    'https://evil.example/search?x=1',
    '/api/search?x=1',
    '/search?x=1\r\nSet-Cookie:a=b',
    '/search?x=%0d%0aSet-Cookie',
    '/search?x=%00',
    '/search?x=%zz',
    '/search?x=%2',
    '/search?x=a b',
    '/search?x=<script>',
    'a'.repeat(5000),
  ])('refuses %j', (path) => {
    expect(safeNextPath(path)).toBeNull();
  });

  // BR-005-03: a filtered search is returned to as it was
  it.each([
    '/search?city=S%C3%A3o+Paulo&type=house,apartment&min=100000',
    '/search?city=Florian%C3%B3polis&page=2',
    '/search?a=1&b=%2F%2F',
    `/search?q=${'a'.repeat(900)}`,
  ])('follows the filtered search %s', (path) => {
    expect(safeNextPath(path)).toBe(path);
  });

  it('allows a path that merely starts like /api', () => {
    expect(safeNextPath('/apiary')).toBe('/apiary');
    expect(safeNextPath('/.well-known/x')).toBe('/.well-known/x');
  });
});

describe('withNext', () => {
  it('adds the escaped next, or nothing when it is unsafe or absent', () => {
    expect(withNext('/login', '/search?city=S%C3%A3o')).toBe(
      '/login?next=%2Fsearch%3Fcity%3DS%25C3%25A3o',
    );
    expect(withNext('/login', '//evil')).toBe('/login');
    expect(withNext('/login', null)).toBe('/login');
  });
});
