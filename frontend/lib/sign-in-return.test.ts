import { afterEach, describe, expect, it, vi } from 'vitest';
import { rememberSignInReturn, takeSignInReturn } from './sign-in-return';

const KEY = 'farol.signInReturn';

afterEach(() => {
  window.sessionStorage.clear();
  vi.restoreAllMocks();
});

// SPEC-005 BR-005-03: the page to return to survives the round trip through Google.
describe('sign-in return', () => {
  it('keeps a safe path and hands it back once', () => {
    rememberSignInReturn('/search?city=S%C3%A3o+Paulo&page=2');

    expect(takeSignInReturn()).toBe('/search?city=S%C3%A3o+Paulo&page=2');
    expect(window.sessionStorage.getItem(KEY)).toBeNull();
    expect(takeSignInReturn()).toBeNull();
  });

  it('does not store an unsafe path, and forgets an older one', () => {
    rememberSignInReturn('/auction/ABC');
    rememberSignInReturn('//evil.example');

    expect(window.sessionStorage.getItem(KEY)).toBeNull();
    expect(takeSignInReturn()).toBeNull();
  });

  it('forgets an older path when there is none now', () => {
    rememberSignInReturn('/auction/ABC');
    rememberSignInReturn(null);

    expect(takeSignInReturn()).toBeNull();
  });

  it('ignores, and removes, an unsafe value planted in storage', () => {
    window.sessionStorage.setItem(KEY, 'https://evil.example/');

    expect(takeSignInReturn()).toBeNull();
    expect(window.sessionStorage.getItem(KEY)).toBeNull();
  });

  it('works without storage', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });

    expect(() => rememberSignInReturn('/search')).not.toThrow();
    expect(takeSignInReturn()).toBeNull();
  });
});
