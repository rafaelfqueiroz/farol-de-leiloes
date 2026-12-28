// SPEC-008 part L: the sample .eml files a person opens in a mail program to check the layouts.
// Fictitious data only (TS-27), and nothing is sent: nodemailer composes into memory.
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeEmailSamples } from './write.js';

const FILES = [
  'digest-minimal.eml',
  'digest.eml',
  'import-alert-blocked-collection.eml',
  'import-alert-failed.eml',
  'import-alert-no-new-list.eml',
  'import-alert-rejected-list.eml',
  'ownership-request-plan-ended.eml',
  'ownership-request.eml',
  'password-recovery-unconfirmed.eml',
  'password-recovery.eml',
  'payment-failed.eml',
  'reminder.eml',
  'support-confirmation.eml',
  'support-notice.eml',
  'verification.eml',
];

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'email-samples-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const read = (name: string) => readFile(join(dir, name), 'utf8');

/** Undoes quoted-printable, which breaks the long lines of a part and writes its accents in hex. */
const unquoted = (eml: string) =>
  Buffer.from(
    eml
      .replaceAll('=\r\n', '')
      .replaceAll(/=([0-9A-F]{2})/g, (_match, hex: string) =>
        String.fromCharCode(Number(`0x${hex}`)),
      ),
    'latin1',
  ).toString('utf8');

describe('writeEmailSamples', () => {
  it('writes one file per e-mail, and one per outcome of the import alert, into the folder it is given, made if absent', async () => {
    const out = join(dir, 'new-folder');

    const written = await writeEmailSamples({ out });

    expect((await readdir(out)).sort()).toEqual(FILES);
    expect(written.sort()).toEqual(FILES.map((name) => join(out, name)));
  });

  it.each([
    ['import-alert-failed.eml', 'Falhou', 'LIST_BLOCKED'],
    ['import-alert-rejected-list.eml', 'Lista rejeitada', 'TRUNCATED_LIST'],
    ['import-alert-no-new-list.eml', 'Sem lista nova em dia útil', 'NO_NEW_LIST'],
    ['import-alert-blocked-collection.eml', 'Coleta de detalhes bloqueada', 'COLLECTION_BLOCKED'],
  ])('%s holds the alert its name says: %s', async (name, result, code) => {
    await writeEmailSamples({ out: dir });

    const eml = unquoted(await read(name));
    expect(eml).toContain(`\r\nResultado: ${result}\r\n`);
    expect(eml).toContain(`\r\n${code}\r\n`);
  });

  // Each holds lines of the text part that only its e-mail writes.
  it.each([
    [
      'digest.eml',
      [
        'Novidades no filtro "Casas em Natal"',
        '- Novo: Casa em Lagoa Nova, Natal/RN',
        'Mostrando 10 de 25. Ver todos: https://farol.example.test/search?state=RN&city=Natal&propertyType=Casa',
        'Mudanças nos imóveis que você acompanha',
        '  Modalidade ou etapa mudou: de Leilão SFI para Venda Direta Online',
        'Não quero mais receber este resumo: https://farol.example.test/avisos/cancelar#exemplo-ficticio',
      ],
    ],
    [
      'digest-minimal.eml',
      [
        'Seu resumo de imóveis de 15/01/2027',
        '- Novo: Casa em Lagoa Nova, Natal/RN',
        'Não quero mais receber este resumo: https://farol.example.test/avisos/cancelar#exemplo-ficticio',
      ],
    ],
    [
      'verification.eml',
      ['Verifique seu e-mail', 'https://farol.example.test/verify-email/exemplo-ficticio'],
    ],
    [
      'password-recovery.eml',
      ['Redefinir senha', 'https://farol.example.test/reset-password/exemplo-ficticio'],
    ],
    [
      'reminder.eml',
      [
        'Lembrete de leilão',
        'Casa em Lagoa Nova, Natal/RN',
        '2º Leilão: 10/02/2027 10:00 (horário de Brasília)',
        'Ver detalhes do leilão: https://farol.example.test/auction/0000000000001',
        'Não quero mais receber lembretes por e-mail: https://farol.example.test/avisos/cancelar#exemplo-ficticio',
      ],
    ],
    [
      'support-confirmation.eml',
      ['Recebemos sua solicitação de suporte', 'Protocolo: FL-2027-000123'],
    ],
    [
      'support-notice.eml',
      ['Nova solicitação de suporte', 'Solicitante: Ana Exemplo (ana@example.test)'],
    ],
    [
      'payment-failed.eml',
      ['Não conseguimos cobrar a renovação do plano', 'https://farol.example.test/office/plan'],
    ],
    [
      'ownership-request.eml',
      [
        'Ana Souza quer passar a titularidade a você',
        'Ver pedido: https://farol.example.test/office',
      ],
    ],
    [
      'ownership-request-plan-ended.eml',
      ['O plano do escritório terminou. Se você aceitar, pode assinar um novo com o seu cartão.'],
    ],
  ])('%s holds the e-mail its name says', async (name, lines) => {
    await writeEmailSamples({ out: dir });

    const eml = unquoted(await read(name));
    for (const line of lines) expect(eml).toContain(`\r\n${line}\r\n`);
  });

  // The plain-text version quotes the person's message the way mail programs quote text.
  it.each(['support-confirmation.eml', 'support-notice.eml'])(
    '%s quotes every line of the message',
    async (name) => {
      await writeEmailSamples({ out: dir });

      expect(unquoted(await read(name))).toContain(
        '\r\n> Não consigo abrir a página de um imóvel.\r\n> Aparece uma tela em branco.\r\n',
      );
    },
  );

  // The name is used once the address is confirmed.
  it.each([
    ['verification.eml', 'Olá.'],
    ['password-recovery.eml', 'Olá, Ana.'],
    ['password-recovery-unconfirmed.eml', 'Olá.'],
    ['reminder.eml', 'Olá, Ana.'],
  ])('%s greets with "%s"', async (name, line) => {
    await writeEmailSamples({ out: dir });

    expect(unquoted(await read(name))).toContain(`\r\n${line}\r\n`);
  });

  // The line about answering, on the e-mails that carry it, with a mailbox that does not exist.
  it.each(['verification.eml', 'password-recovery.eml', 'payment-failed.eml', 'reminder.eml'])(
    '%s says not to reply and where to write to the support',
    async (name) => {
      await writeEmailSamples({ out: dir });

      expect(unquoted(await read(name))).toContain(
        '\r\nEste é um e-mail automático, por favor não responda. Para falar com o suporte, escreva para suporte@farol.example.test.\r\n',
      );
    },
  );

  it('the minimal digest holds one property and nothing cut', async () => {
    await writeEmailSamples({ out: dir });

    const eml = unquoted(await read('digest-minimal.eml'));
    expect(eml.split('\r\n').filter((line) => line.startsWith('- '))).toHaveLength(1);
    expect(eml).not.toContain('Mostrando');
    expect(eml).not.toContain('Mudanças');
    expect(eml).not.toContain('responda');
  });

  it('writes whole messages: HTML and text in UTF-8, CRLF lines, fictitious addresses, no reply-to header', async () => {
    await writeEmailSamples({ out: dir });

    for (const name of FILES) {
      const eml = await read(name);
      expect(eml).toContain('Content-Type: multipart/alternative');
      expect(eml).toContain('Content-Type: text/plain; charset=utf-8');
      expect(eml).toContain('Content-Type: text/html; charset=utf-8');
      expect(eml.replaceAll('\r\n', '')).not.toContain('\n');
      expect(eml).toMatch(/^From: .*<avisos@farol\.example\.test>\r$/m);
      expect(eml).toMatch(/^To: admin@example\.test\r$/m);
      expect(eml).toMatch(/^Subject: /m);
      expect(eml).not.toMatch(/^Reply-To:/m);
    }
  });

  // So a sent sample shows whether the sender's DKIM signature covers them.
  it('writes the one-click unsubscribe headers on the optional e-mails and on no other', async () => {
    await writeEmailSamples({ out: dir });

    for (const name of FILES) {
      // Headers are folded; unfolded, each is one line.
      const headers = (await read(name)).split('\r\n\r\n')[0]?.replaceAll(/\r\n[ \t]+/g, ' ');
      if (name === 'reminder.eml' || name.startsWith('digest')) {
        expect(headers).toMatch(
          /^List-Unsubscribe: <https:\/\/farol\.example\.test\/api\/unsubscribe\/exemplo-ficticio>\r?$/m,
        );
        expect(headers).toMatch(/^List-Unsubscribe-Post: List-Unsubscribe=One-Click\r?$/m);
      } else {
        expect(headers).not.toContain('List-Unsubscribe');
      }
    }
  });

  it('takes the sender and the recipient of the person who will send one', async () => {
    await writeEmailSamples({
      out: dir,
      from: 'remetente@example.test',
      to: 'destinatario@example.test',
    });

    const eml = await read('import-alert-failed.eml');
    expect(eml).toMatch(/^From: remetente@example\.test\r$/m);
    expect(eml).toMatch(/^To: destinatario@example\.test\r$/m);
  });
});
