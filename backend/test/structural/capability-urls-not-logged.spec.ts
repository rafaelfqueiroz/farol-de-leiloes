// SPEC-008 (#8, SC-15): the address a mail program posts to (RFC 8058) holds the link's token in
// its path. Caddy keeps no access log, but it logs a request it could not serve, so its logger has
// to take the token out.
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

  it('rewrites the token of an unsubscribe address in every line it does log', () => {
    const filter = directives.find((line) => line.startsWith('request>uri regexp'));
    const [, pattern, replacement] = /"([^"]+)" "([^"]+)"$/.exec(filter ?? '') ?? [];

    expect(pattern).toBeDefined();
    const logged = '/api/unsubscribe/Ab1_-token-value'.replace(
      new RegExp(pattern ?? ''),
      replacement ?? '',
    );
    expect(logged).toBe('/api/unsubscribe/REDACTED');
    expect(directives).toContain('format filter {');
  });

  it('declares the logger in the global options, the first block of the file', () => {
    expect(directives[0]).toBe('{');
    expect(directives[1]).toBe('log default {');
  });
});
