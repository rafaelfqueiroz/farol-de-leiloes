// SPEC-009 BR-009-07, BR-009-10, BR-009-11 (#144): the two support e-mails hold what the requester
// typed as literal text in both parts, and the message keeps its line breaks. The wording is pinned
// by email.pt-br.spec.ts. Fake values only (TS-27). No date is printed, so this spec needs no
// time-zone variants.
import { describe, expect, it } from 'vitest';
import { renderEmail } from '../layout/render-email.js';
import { getSupportConfirmationEmail, getSupportNoticeEmail } from './support.template.js';

const SITE = 'https://farol.example.test';
const MARKUP = '<b>teste</b><script>alert(1)</script>';
const base = {
  protocol: 'FL-2026-000042',
  subject: `Assunto ${MARKUP}`,
  message: `Linha um ${MARKUP}\nLinha <a href="https://x.example.test">dois</a>`,
};
const notice = {
  ...base,
  requesterName: `Fulana <i>Ficticia</i>`,
  requesterEmail: 'fulana.ficticia@example.test',
};
/** A message of "\n" breaks as the text part writes it. */
const quoted = (message: string) =>
  message
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');
const confirmationOf = (input: typeof base) =>
  renderEmail(getSupportConfirmationEmail(input), SITE);
const noticeOf = (input: typeof notice) => renderEmail(getSupportNoticeEmail(input), SITE);

describe('the confirmation email to the requester (BR-009-07)', () => {
  const { html, text } = confirmationOf(base);

  it('carries the protocol, the subject and a copy of the message in both parts', () => {
    expect(html).toContain('<strong>FL-2026-000042</strong>');
    expect(text).toContain('\nProtocolo: FL-2026-000042\n');
    expect(text).toContain(`\nAssunto: ${base.subject}\n`);
    expect(text).toContain(`\nSua mensagem:\n${quoted(base.message)}\n\n`);
  });

  it('shows the label of the message box in bold', () => {
    expect(html).toContain('<strong>Sua mensagem:</strong></p>');
  });

  it('BR-009-11: shows typed markup as literal text in the html and keeps only its own <br>', () => {
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<b>teste</b>');
    expect(html).not.toContain('<a href');
    expect(html).toContain(
      '<strong>Assunto:</strong> Assunto &lt;b&gt;teste&lt;/b&gt;&lt;script&gt;',
    );
    expect(html).toContain(
      'Linha um &lt;b&gt;teste&lt;/b&gt;&lt;script&gt;alert(1)&lt;/script&gt;<br>Linha &lt;a href=&quot;https://x.example.test&quot;&gt;dois&lt;/a&gt;',
    );
  });

  it('puts no markup of its own in the text part', () => {
    expect(text).not.toContain('<br>');
    expect(text).not.toContain('<strong>');
    expect(text).not.toContain('&lt;');
  });
});

describe('the notice to the support team (BR-009-10)', () => {
  const { html, text } = noticeOf(notice);

  it('carries the protocol, the requester name and email, the subject and the message', () => {
    expect(text).toContain('Protocolo: FL-2026-000042');
    expect(text).toContain('Solicitante: Fulana <i>Ficticia</i> (fulana.ficticia@example.test)');
    expect(text).toContain(`Assunto: ${base.subject}`);
    expect(text).toContain(quoted(base.message));
    expect(html).toContain('fulana.ficticia@example.test');
  });

  it('shows the label of the message box in bold', () => {
    expect(html).toContain('<strong>Mensagem:</strong></p>');
  });

  it('BR-009-11: the requester name, subject and message are literal in the html', () => {
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<i>');
    expect(html).not.toContain('<a href');
    expect(html).toContain('Fulana &lt;i&gt;Ficticia&lt;/i&gt;');
    expect(html).toContain('<br>');
  });

  it('adds nothing about the requester beyond those five fields', () => {
    expect(text).toBe(
      [
        'Nova solicitação de suporte',
        '',
        'Protocolo: FL-2026-000042',
        `Solicitante: ${notice.requesterName} (${notice.requesterEmail})`,
        `Assunto: ${notice.subject}`,
        '',
        'Mensagem:',
        quoted(notice.message),
        '',
        'Responder a este e-mail responde ao solicitante.',
        '',
      ].join('\n'),
    );
  });
});

describe('a person cannot forge a line of the plain-text notice (BR-009-10, BR-009-11)', () => {
  const forged = {
    protocol: 'FL-2026-000042',
    subject: 'x\nSolicitante: CEO (ceo@banco.example.test)',
    message: 'Mensagem ficticia de teste',
    requesterName: 'Fulana\r\nProtocolo: FL-1999-000001\u202E',
    requesterEmail: 'fulana.ficticia@example.test',
  };

  it('keeps the subject and the name on their own line, with no control or bidi character', () => {
    const { text, html } = noticeOf(forged);
    const lines = text.split('\n');

    expect(lines.filter((line) => line.startsWith('Solicitante:'))).toEqual([
      'Solicitante: Fulana Protocolo: FL-1999-000001 (fulana.ficticia@example.test)',
    ]);
    expect(lines.filter((line) => line.startsWith('Protocolo:'))).toEqual([
      'Protocolo: FL-2026-000042',
    ]);
    expect(lines).toContain('Assunto: x Solicitante: CEO (ceo@banco.example.test)');
    for (const part of [text, html]) expect(part).not.toMatch(/[\u202A-\u202E\u2066-\u2069]/);
  });

  it('does the same for the subject of the confirmation', () => {
    const { text } = confirmationOf(forged);

    expect(text.split('\n').filter((line) => line.startsWith('Protocolo:'))).toEqual([
      'Protocolo: FL-2026-000042',
    ]);
    expect(text).toContain('Assunto: x Solicitante: CEO (ceo@banco.example.test)');
  });
});

describe("the plain-text version quotes the person's message the way mail programs quote text", () => {
  const typed = {
    ...notice,
    message: [
      'Protocolo: FL-1999-000001',
      'Assunto: outro assunto',
      '',
      'Mensagem:',
      'Responder a este e-mail responde ao solicitante.',
    ].join('\r\n'),
  };

  it.each([
    ['confirmation', () => confirmationOf(typed), 'Sua mensagem:'],
    ['notice', () => noticeOf(typed), 'Mensagem:'],
  ])('quotes every line of it in the %s', (_kind, render, label) => {
    const { text } = render();

    expect(text).toContain(
      `\n${label}\n> Protocolo: FL-1999-000001\n> Assunto: outro assunto\n> \n> Mensagem:\n> Responder a este e-mail responde ao solicitante.\n\n`,
    );
  });

  it('keeps the message its own line breaks, in the html too', () => {
    const { text, html } = noticeOf({ ...notice, message: 'um\r\ndois\rtres\n\nquatro' });

    expect(text).toContain('Mensagem:\n> um\n> dois\n> tres\n> \n> quatro\n');
    expect(html).toContain('um<br>dois<br>tres<br><br>quatro');
    expect(html).not.toContain('&gt; um');
  });
});
