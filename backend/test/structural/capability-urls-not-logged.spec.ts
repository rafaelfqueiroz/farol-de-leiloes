// SC-15: a link's token can be in an address's path: the recovery and confirmation pages, and the
// address a mail program posts to (SPEC-008, RFC 8058). Caddy keeps no access log, but it logs a
// request it could not serve, so its logger has to take the token out.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const CADDYFILE = readFileSync(
  join(import.meta.dirname, '..', '..', '..', 'deploy', 'Caddyfile'),
  'utf8',
);
const directives = CADDYFILE.split('\n')
  .map((line) => line.trim())
  .filter((line) => line !== '' && !line.startsWith('#'));

describe('Caddy and capability URLs', () => {
  it('turns on no access log', () => {
    // the one `log` directive is the global logger's, which filters
    expect(directives.filter((line) => /^log\b/.test(line))).toEqual(['log default {']);
  });

  // The proxy's patterns are Go's (RE2); these use only what reads the same in JavaScript.
  const filterOf = (field: string) => {
    const lines = directives.filter((line) => line.startsWith(`${field} `));
    // Caddy takes one filter per field
    expect(lines).toHaveLength(1);
    return lines[0] ?? '';
  };
  const logged = (field: string, value: string) => {
    const [, pattern, replacement] = / regexp "([^"]+)" "([^"]+)"$/.exec(filterOf(field)) ?? [];
    expect(pattern).toBeDefined();
    return value.replace(new RegExp(pattern ?? '', 'g'), replacement ?? '');
  };

  const TOKEN = 'ab12cd34'.repeat(8);
  const ADDRESSES = ['/api/unsubscribe', '/reset-password', '/verify-email'];

  it.each(ADDRESSES)('rewrites the token of a %s address in the logged URI', (address) => {
    for (const token of [TOKEN, TOKEN.replaceAll('a', '%61')]) {
      expect(logged('request>uri', `${address}/${token}`)).toBe(`${address}/REDACTED`);
      expect(logged('request>uri', `${address}/${token}/`)).toBe(`${address}/REDACTED`);
      expect(logged('request>uri', `${address}/${token}?_rsc=1`)).toBe(
        `${address}/REDACTED?_rsc=1`,
      );
    }
    expect(directives).toContain('format filter {');
  });

  // the headers that hold a page's address: the browser's referrer and Next's router
  it.each(['request>headers>Referer', 'request>headers>Next-Url'])(
    'rewrites the token in %s',
    (field) => {
      for (const address of ADDRESSES) {
        expect(logged(field, `https://site.example.test${address}/${TOKEN}`)).toBe(
          `https://site.example.test${address}/REDACTED`,
        );
      }
    },
  );

  it('drops the router state, which holds the token apart from its route name', () => {
    expect(filterOf('request>headers>Next-Router-State-Tree')).toBe(
      'request>headers>Next-Router-State-Tree delete',
    );
  });

  it('leaves the addresses that hold no token', () => {
    for (const address of [
      '/reset-password',
      '/verify-email',
      '/api/auth/verify-email',
      '/api/auth/reset-password',
      '/api/auth/reset-password-request',
    ]) {
      expect(logged('request>uri', address)).toBe(address);
    }
  });

  it('declares the logger in the global options, the first block of the file', () => {
    expect(directives[0]).toBe('{');
    expect(directives[1]).toBe('log default {');
  });
});
