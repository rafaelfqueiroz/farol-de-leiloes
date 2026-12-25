// Issue #144 ("every email template"): the account name is text a person typed, so the verification
// and password recovery e-mails show it as plain text, never as markup. Their links go only to the
// site, exactly as given. The wording is pinned by email.pt-br.spec.ts. Fake values only (TS-27).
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

describe.each([
  ['verification', getVerificationEmail, `${SITE}/verify-email/token-ficticio`],
  ['password recovery', getPasswordResetEmail, `${SITE}/reset-password/token-ficticio`],
])('the %s email (#144)', (_kind, template, url) => {
  it('shows the account name as literal text in both parts', () => {
    const { html, text } = renderEmail(template(NAME, url, SUPPORT), SITE);

    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(html).toContain(`Olá, <strong>${ESCAPED}</strong>.`);
    expect(text).toContain(`\n\nOlá, ${NAME}.\n\n`);
  });

  it('links the button to the address, writes it to copy, and has it in the text', () => {
    const { html, text } = renderEmail(template('Fulana Ficticia', url, SUPPORT), SITE);
    const anchors = elementsOf(parse(html)).filter((element) => element.tagName === 'a');

    expect(anchors.map((anchor) => attributeOf(anchor, 'href'))).toEqual([url]);
    expect(html).toContain(`>${url}</span>`);
    expect(text.split('\n')).toContain(url);
  });

  it('shows the deadline of the link in the warning style', () => {
    const { html } = renderEmail(template('Fulana Ficticia', url, SUPPORT), SITE);

    expect(html).toMatch(/<p class="e-warning"[^>]*>Este link expira em [^<]+<\/p>/);
  });

  it('cannot be sent with a link to anywhere but the site', () => {
    const elsewhere = url.replace(SITE, 'https://evil.example');

    expect(() => renderEmail(template('Fulana', elsewhere, SUPPORT), SITE)).toThrow(
      'not a page of the site',
    );
  });
});
