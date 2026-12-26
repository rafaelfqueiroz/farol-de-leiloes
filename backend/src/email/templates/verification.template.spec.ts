// Issue #144 ("every email template"): the account name is text a person typed, so the password
// recovery e-mail shows it as plain text, never as markup. The name is used once the address is
// confirmed, so the verification e-mail never has it. The links of both go only to the site, exactly
// as given. The wording is pinned by email.pt-br.spec.ts. Fake values only (TS-27).
import { parse } from 'parse5';
import { describe, expect, it } from 'vitest';
import { attributeOf, elementsOf } from '../../common/html/html-tree.js';
import { renderEmail } from '../layout/render-email.js';
import { getPasswordResetEmail, getVerificationEmail } from './verification.template.js';

const SITE = 'https://farol.example.test';
const SUPPORT = 'suporte-ficticio@example.test';
const NAME = '<img src=x onerror=alert(1)><script>alert(2)</script>"\'&';
const ESCAPED =
  '&lt;img src=x onerror=alert(1)&gt;&lt;script&gt;alert(2)&lt;/script&gt;&quot;&#39;&amp;';

const TEMPLATES = [
  [
    'verification',
    (name: string, url: string) => getVerificationEmail(name, url, SUPPORT),
    `${SITE}/verify-email/token-ficticio`,
  ],
  [
    'password recovery',
    (name: string, url: string) => getPasswordResetEmail(name, url, SUPPORT, true),
    `${SITE}/reset-password/token-ficticio`,
  ],
] as const;

describe('the account name in the account e-mails (#144)', () => {
  const url = `${SITE}/reset-password/token-ficticio`;

  it('is literal text in both parts of the recovery e-mail of a confirmed address', () => {
    const { html, text } = renderEmail(getPasswordResetEmail(NAME, url, SUPPORT, true), SITE);

    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(html).toContain(`Olá, <strong>${ESCAPED}</strong>.`);
    expect(text).toContain(`\n\nOlá, ${NAME}.\n\n`);
  });

  it.each([
    ['verification', getVerificationEmail('Fulana Ficticia', url, SUPPORT)],
    ['password recovery', getPasswordResetEmail('Fulana Ficticia', url, SUPPORT, false)],
  ])('is in neither part of the %s e-mail to an address not confirmed', (_kind, content) => {
    const { html, text } = renderEmail(content, SITE);

    expect(html).toContain('>Olá.</p>');
    expect(text).toContain('\n\nOlá.\n\n');
    expect(`${html}${text}`).not.toContain('Fulana');
  });
});

describe.each(TEMPLATES)('the %s email (#144)', (_kind, template, url) => {
  it('links the button to the address, writes it to copy, and has it in the text', () => {
    const { html, text } = renderEmail(template('Fulana Ficticia', url), SITE);
    const anchors = elementsOf(parse(html)).filter((element) => element.tagName === 'a');

    expect(anchors.map((anchor) => attributeOf(anchor, 'href'))).toEqual([url]);
    expect(html).toContain(`>${url}</span>`);
    expect(text.split('\n')).toContain(url);
  });

  it('shows the deadline of the link in the warning style', () => {
    const { html } = renderEmail(template('Fulana Ficticia', url), SITE);

    expect(html).toMatch(/<p class="e-warning"[^>]*>Este link expira em [^<]+<\/p>/);
  });

  it('cannot be sent with a link to anywhere but the site', () => {
    const elsewhere = url.replace(SITE, 'https://evil.example');

    expect(() => renderEmail(template('Fulana', elsewhere), SITE)).toThrow(
      'not a page of the site',
    );
  });
});
