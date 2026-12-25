// Issue #144 / SPEC-009 BR-009-11: text typed by the user is plain text in every support email.
// Regression: the html part of the old support mail interpolated name, title and description raw,
// so markup in them was interpreted by the mail client. This spec was written against that code
// first and failed on it (an html part holding a live <script> and <a href>). Fake values only (TS-27).
import { describe, expect, it } from 'vitest';
import { EmailService } from './email.service.js';
import { FakeMailer } from '../../test/fakes/fake-mailer.js';
import { testConfigService } from '../../test/support/test-env.js';

const SCRIPT = '<script>alert(1)</script>';
const LINK = '<a href="https://phishing.example.test/login">entre aqui</a>';

function serviceWithMailer() {
  const mailer = new FakeMailer();
  const service = new EmailService(testConfigService(), mailer);
  const sent = () => mailer.sent as unknown as Record<string, unknown>[];
  return { service, sent };
}

describe('support emails never interpret user text as markup (#144, BR-009-11)', () => {
  const typed = {
    protocol: 'FL-2026-000001',
    subject: `Assunto ${LINK}`,
    message: `Mensagem <b>teste</b>${SCRIPT}\n${LINK}`,
  };

  it('the confirmation to the requester escapes the subject and the message in the html part', async () => {
    const { service, sent } = serviceWithMailer();

    await service.sendSupportConfirmationEmail({
      ...typed,
      to: 'fulana.ficticia@example.test',
    });

    const html = sent()[0]?.['html'] as string;
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<a href');
    expect(html).not.toContain('<b>teste</b>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;a href=&quot;https://phishing.example.test/login&quot;&gt;');
  });

  it('the notice to the team escapes the requester name, the subject and the message', async () => {
    const { service, sent } = serviceWithMailer();

    await service.sendSupportNoticeEmail({
      ...typed,
      to: 'suporte-ficticio@example.test',
      requesterName: `Fulana ${SCRIPT}`,
      requesterEmail: 'fulana.ficticia@example.test',
    });

    const html = sent()[0]?.['html'] as string;
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<a href');
    expect(html).not.toContain('<b>teste</b>');
    expect(html).toContain('Fulana &lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;a href=&quot;https://phishing.example.test/login&quot;&gt;');
  });

  it('puts nothing the requester typed in a header: the Subject is fixed text and the protocol', async () => {
    const { service, sent } = serviceWithMailer();

    await service.sendSupportConfirmationEmail({
      ...typed,
      subject: 'Oi\r\nBcc: alvo@example.test',
      to: 'fulana.ficticia@example.test',
    });
    await service.sendSupportNoticeEmail({
      ...typed,
      subject: 'Oi\r\nBcc: alvo@example.test',
      to: 'suporte-ficticio@example.test',
      requesterName: 'Fulana',
      requesterEmail: 'fulana.ficticia@example.test',
    });

    const [confirmation, notice] = sent();
    expect(confirmation?.['subject']).toBe(
      'Recebemos sua solicitação de suporte FL-2026-000001 - Farol dos Leilões',
    );
    expect(notice?.['subject']).toBe('[Suporte] Nova solicitação FL-2026-000001');
    // The header fields (everything but the bodies) hold nothing of what was typed.
    const headers = [confirmation, notice].map((message) =>
      Object.fromEntries(
        Object.entries(message ?? {}).filter(([key]) => key !== 'html' && key !== 'text'),
      ),
    );
    expect(JSON.stringify(headers)).not.toContain('Bcc: alvo');
  });

  it('BR-009-10: the notice goes to the given address, replying to the requester', async () => {
    const { service, sent } = serviceWithMailer();

    await service.sendSupportNoticeEmail({
      ...typed,
      to: 'suporte-ficticio@example.test',
      requesterName: 'Fulana',
      requesterEmail: 'fulana.ficticia@example.test',
    });

    expect(sent()[0]).toMatchObject({
      to: 'suporte-ficticio@example.test',
      replyTo: 'fulana.ficticia@example.test',
    });
  });

  it('BR-009-07: the confirmation asks for no Message-ID: the sender replaces any we set', async () => {
    const { service, sent } = serviceWithMailer();

    await service.sendSupportConfirmationEmail({ ...typed, to: 'fulana.ficticia@example.test' });

    expect(Object.keys(sent()[0] ?? {}).sort()).toEqual(
      ['html', 'replyTo', 'subject', 'text', 'to', 'type'].sort(),
    );
  });
});
