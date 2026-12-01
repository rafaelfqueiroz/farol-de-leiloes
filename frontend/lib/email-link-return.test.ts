import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EMAIL_LINK_RETURN_TTL_MS,
  rememberEmailLinkReturn,
  takeEmailLinkReturn,
} from './email-link-return';

const KEY = 'farol.emailLinkReturn';
const T0 = 1_800_000_000_000;

afterEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

// SPEC-005 BR-005-03, SPEC-001 BR-001-05: the page to come back to after confirming the e-mail.
describe('e-mail link return', () => {
  it('keeps a safe path with its time and hands it back once', () => {
    rememberEmailLinkReturn('/search?city=Rio&page=2', T0);

    expect(JSON.parse(window.localStorage.getItem(KEY) ?? '')).toEqual({
      path: '/search?city=Rio&page=2',
      at: T0,
    });
    expect(takeEmailLinkReturn(T0 + 1000)).toBe('/search?city=Rio&page=2');
    expect(window.localStorage.getItem(KEY)).toBeNull();
    expect(takeEmailLinkReturn(T0 + 1000)).toBeNull();
  });

  it('does not store an unsafe path, and forgets an older one', () => {
    rememberEmailLinkReturn('/auction/ABC', T0);
    rememberEmailLinkReturn('//evil.example', T0);

    expect(window.localStorage.getItem(KEY)).toBeNull();
    rememberEmailLinkReturn('/auction/ABC', T0);
    rememberEmailLinkReturn(null, T0);
    expect(takeEmailLinkReturn(T0)).toBeNull();
  });

  it('is still good at exactly 24 h and gone after it (BR-001-05)', () => {
    rememberEmailLinkReturn('/plans', T0);
    expect(takeEmailLinkReturn(T0 + EMAIL_LINK_RETURN_TTL_MS)).toBe('/plans');

    rememberEmailLinkReturn('/plans', T0);
    expect(takeEmailLinkReturn(T0 + EMAIL_LINK_RETURN_TTL_MS + 1)).toBeNull();
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it('uses the clock by default', () => {
    vi.useFakeTimers({ now: T0 });
    try {
      rememberEmailLinkReturn('/plans');
      vi.setSystemTime(T0 + EMAIL_LINK_RETURN_TTL_MS + 1);
      expect(takeEmailLinkReturn()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['an unsafe path', JSON.stringify({ path: 'https://evil.example/', at: T0 })],
    ['a path under /api', JSON.stringify({ path: '/api/auth/logout', at: T0 })],
    ['a missing time', JSON.stringify({ path: '/plans' })],
    ['a time in the future', JSON.stringify({ path: '/plans', at: T0 + 10_000 })],
    ['a bare string', '/plans'],
    ['not JSON', '{'],
    ['null', 'null'],
  ])('ignores, and removes, %s planted in storage', (_name, planted) => {
    window.localStorage.setItem(KEY, planted);

    expect(takeEmailLinkReturn(T0)).toBeNull();
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it('does not touch the Google round-trip key', () => {
    window.sessionStorage.setItem('farol.signInReturn', '/plans');
    rememberEmailLinkReturn('/search', T0);
    takeEmailLinkReturn(T0);

    expect(window.sessionStorage.getItem('farol.signInReturn')).toBe('/plans');
    window.sessionStorage.clear();
  });

  it('survives blocked storage', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });

    expect(() => rememberEmailLinkReturn('/plans', T0)).not.toThrow();
    expect(takeEmailLinkReturn(T0)).toBeNull();
  });
});
