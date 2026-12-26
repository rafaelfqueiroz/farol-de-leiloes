// SPEC-008 part L: the urls of `button` and `copy-link` blocks and of footer links go through this
// check and must be on the site's address (SC-15: no address in errors). Nothing else in a message
// is checked.
import { describe, expect, it } from 'vitest';
import { siteLink } from './site-link.js';

const SITE = 'https://farol.example.test';

describe('siteLink', () => {
  it.each([
    'https://farol.example.test/verify-email/token-ficticio',
    'https://farol.example.test/avisos/cancelar#token-ficticio',
    'https://farol.example.test/search?state=RN&city=Natal',
    'https://farol.example.test',
  ])('takes a page of our own site: %s', (url) => {
    expect(siteLink(url, SITE)).toBe(new URL(url).href);
  });

  it('takes a plain http page when the site itself is http', () => {
    expect(siteLink('http://localhost:3001/office/plan', 'http://localhost:3001')).toBe(
      'http://localhost:3001/office/plan',
    );
  });

  it.each([
    ['another host', 'https://evil.example.test/page'],
    ['a longer host', 'https://farol.example.test.evil.example/page'],
    ['a subdomain', 'https://a.farol.example.test/page'],
    ['another port', 'https://farol.example.test:8443/page'],
    ['another scheme of our host', 'http://farol.example.test/page'],
    ['a user name', 'https://someone@farol.example.test/page'],
    ['a password', 'https://:secret@farol.example.test/page'],
    ['a user name that looks like our host', 'https://farol.example.test@evil.example.test/page'],
    ['a script', 'javascript:alert(1)'],
    ['data', 'data:text/html,token-ficticio'],
    ['a blob of our origin', 'blob:https://farol.example.test/token-ficticio'],
    ['a relative path', '/office/plan'],
    ['a protocol-relative address', '//farol.example.test/page'],
    ['nothing', ''],
  ])('refuses %s, and says nothing of the address', (_case, url) => {
    let message = '';
    try {
      siteLink(url, SITE);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toBe('An e-mail link that is not a page of the site was refused');
  });
});
