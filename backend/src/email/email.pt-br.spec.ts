// #136 / BR-003-18, BR-003-22: every email the API sends is correct pt-BR ("e-mail", accents,
// <html lang="pt-BR">) and reaches the wire as UTF-8. The copy is pinned block by block, then each
// message is composed by nodemailer itself (stream transport, nothing leaves the process, TS-07).
// The reminder's html copy is covered by reminder.template.spec.ts; its subject and wire form are
// pinned here. Fake values only (TS-27).
import * as nodemailer from 'nodemailer';
import { parse } from 'parse5';
import { describe, expect, it } from 'vitest';
import { testConfigService } from '../../test/support/test-env.js';
import { elementsOf, textOf } from '../common/html/html-tree.js';
import { EmailService } from './email.service.js';
import { SmtpMailer } from './smtp-mailer.js';
import { FakeClock } from '../../test/fakes/fake-clock.js';
import { InstantSleeper } from '../../test/fakes/instant-sleeper.js';
import { getImportAlertEmailTemplate } from './templates/import-alert.template.js';
import { getPaymentFailedEmailTemplate } from './templates/payment-failed.template.js';
import {
  getSupportConfirmationEmail,
  getSupportNoticeEmail,
} from './templates/support.template.js';
import {
  getPasswordResetEmailTemplate,
  getVerificationEmailTemplate,
} from './templates/verification.template.js';

const NAME = 'Fulana Ficticia';
const ADDRESS = 'fulana.ficticia@example.test';
const URL = 'https://example.test/link-ficticio';
const support = {
  protocol: 'FL-2026-000001',
  subject: 'Assunto ficticio',
  message: 'Mensagem ficticia',
};
const notice = { ...support, requesterName: NAME, requesterEmail: ADDRESS };
const alert = {
  date: '23/11/2026',
  outcomeLabel: 'Falhou',
  reasonText: 'Motivo ficticio',
  codes: ['LIST_BLOCKED'],
};

/** The text of each heading, paragraph and link of an html body, in document order. */
function blocks(html: string): string[] {
  return elementsOf(parse(html))
    .filter((element) => ['h2', 'p', 'a'].includes(element.tagName))
    .map((element) => textOf(element).trim());
}

const COPY: [string, () => string, string[]][] = [
  [
    'verification',
    () => getVerificationEmailTemplate(NAME, URL),
    [
      'Verifique seu e-mail',
      `Olá, ${NAME}!`,
      'Obrigado por se cadastrar no Farol dos Leilões.',
      'Para completar seu cadastro e ter acesso completo à plataforma, por favor verifique seu e-mail clicando no botão abaixo:',
      'Verificar E-mail',
      'Ou copie e cole o link abaixo no seu navegador:',
      URL,
      'Este link expira em 24 horas.',
      'Se você não criou uma conta no Farol dos Leilões, por favor ignore este e-mail.',
      'Este e-mail foi enviado automaticamente, por favor não responda.',
    ],
  ],
  [
    'password reset',
    () => getPasswordResetEmailTemplate(NAME, URL),
    [
      'Redefinir Senha',
      `Olá, ${NAME}!`,
      'Recebemos uma solicitação para redefinir a senha da sua conta no Farol dos Leilões.',
      'Clique no botão abaixo para criar uma nova senha:',
      'Redefinir Senha',
      'Ou copie e cole o link abaixo no seu navegador:',
      URL,
      'Este link expira em 1 hora.',
      'Se você não solicitou a redefinição de senha, por favor ignore este e-mail. Sua senha permanecerá a mesma.',
      'Este e-mail foi enviado automaticamente, por favor não responda.',
    ],
  ],
  [
    'support confirmation',
    () => getSupportConfirmationEmail(support).html,
    [
      'Recebemos sua solicitação de suporte',
      `Seu número de protocolo é ${support.protocol}. Guarde-o para qualquer acompanhamento.`,
      `Assunto: ${support.subject}`,
      'Sua mensagem:',
      support.message,
      'Nossa equipe responde por e-mail, fora do produto.',
      'Este e-mail foi enviado automaticamente para confirmar o registro da sua solicitação.',
    ],
  ],
  [
    'support notice',
    () => getSupportNoticeEmail(notice).html,
    [
      'Nova solicitação de suporte',
      `Protocolo: ${support.protocol}`,
      `Solicitante: ${NAME} (${ADDRESS})`,
      `Assunto: ${support.subject}`,
      'Mensagem:',
      support.message,
      'Responder a este e-mail responde ao solicitante.',
    ],
  ],
  [
    'payment failed',
    () => getPaymentFailedEmailTemplate(NAME, URL),
    [
      'Não conseguimos cobrar a renovação do plano',
      `Olá, ${NAME}!`,
      'A cobrança da renovação do plano do seu escritório no Farol dos Leilões não foi concluída. Vamos tentar de novo nos próximos dias.',
      'Para evitar que o plano seja encerrado, atualize a forma de pagamento:',
      'Atualizar forma de pagamento',
      'Ou copie e cole o link abaixo no seu navegador:',
      URL,
      'Enquanto a cobrança é tentada, o plano continua valendo e as jornadas em andamento seguem normalmente.',
      'Todos os membros do escritório recebem este aviso.',
      'Este e-mail foi enviado automaticamente, por favor não responda.',
    ],
  ],
  [
    'import alert',
    () => getImportAlertEmailTemplate(alert),
    [
      'Importação do Caixa: Falhou',
      'Dia (horário de Brasília): 23/11/2026',
      'Resultado: Falhou',
      'Motivo: Motivo ficticio',
      'Os dados dos imóveis e o horário da última atualização ficaram como estavam antes, exceto quando o resultado diz que a lista foi aplicada.',
      'Códigos da execução (para consultar o registro e o runbook):',
      'LIST_BLOCKED',
      'Todos os administradores recebem este aviso, uma vez por execução.',
      'Este e-mail foi enviado automaticamente, por favor não responda.',
    ],
  ],
];

describe.each(COPY)('the %s email copy (#136, BR-003-18, BR-003-22)', (_kind, render, expected) => {
  it('is declared as a pt-BR UTF-8 document and says exactly this', () => {
    const html = render();

    expect(html).toContain('<html lang="pt-BR">');
    expect(html).toContain('<meta charset="utf-8">');
    expect(blocks(html)).toEqual(expected);
  });
});

describe('the text part of the support confirmation (#136, BR-009-07)', () => {
  it('says exactly this', () => {
    expect(getSupportConfirmationEmail(support).text).toBe(
      [
        'Recebemos sua solicitação de suporte',
        '',
        'Protocolo: FL-2026-000001',
        'Assunto: Assunto ficticio',
        '',
        'Sua mensagem:',
        'Mensagem ficticia',
        '',
        'Nossa equipe responde por e-mail, fora do produto.',
        '',
      ].join('\n'),
    );
  });
});

/** RFC 2047: the encoded words of a header, back to text. */
function decodeHeader(value: string): string {
  return value
    .replace(/\?=\s+=\?/g, '?==?')
    .replace(/(?:=\?UTF-8\?[QB]\?[^?]*\?=)+/gi, (run) =>
      Buffer.concat(
        [...run.matchAll(/=\?UTF-8\?([QB])\?([^?]*)\?=/gi)].map(([, kind, data = '']) =>
          kind?.toUpperCase() === 'B'
            ? Buffer.from(data, 'base64')
            : decodeQuotedPrintable(data.replaceAll('_', ' ')),
        ),
      ).toString('utf8'),
    );
}

function decodeQuotedPrintable(data: string): Buffer {
  const bytes = data
    .replace(/=\r?\n/g, '')
    .replace(/=([0-9A-F]{2})/gi, (_all, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  return Buffer.from(bytes, 'latin1');
}

/** Sends through the real service and a real nodemailer composer; returns the raw MIME message. */
async function compose(send: (service: EmailService) => Promise<unknown>): Promise<string> {
  const composer = nodemailer.createTransport({
    streamTransport: true,
    buffer: true,
    newline: 'unix',
  });
  let raw = '';
  const clock = new FakeClock();
  const config = testConfigService();
  const mailer = new SmtpMailer(config, clock, new InstantSleeper(clock));
  (mailer as unknown as { transporter: unknown }).transporter = {
    sendMail: async (mail: nodemailer.SendMailOptions) => {
      const info = await composer.sendMail(mail);
      raw = (info.message as Buffer).toString('utf8');
    },
  };
  const service = new EmailService(config, mailer);
  await send(service);
  return raw;
}

function subjectOf(raw: string): string {
  const folded = /^Subject: (.*(?:\n[ \t].*)*)/m.exec(raw)?.[1] ?? '';
  return decodeHeader(folded.replace(/\n[ \t]+/g, ' '));
}

/** The decoded text of every `text/*` part of a message, with the charset each one declares. */
function textParts(raw: string): { type: string; charset: string; body: string }[] {
  const boundary = /boundary="([^"]+)"/.exec(raw)?.[1];
  const entities = boundary === undefined ? [raw] : raw.split(`\n--${boundary}`).slice(1, -1);
  return entities.map((entity) => {
    const [headers = '', ...rest] = entity.replace(/^\n/, '').split('\n\n');
    const body = rest.join('\n\n');
    const [, type = '', charset = ''] =
      /^Content-Type: (text\/[a-z]+); charset=([\w-]+)/m.exec(headers) ?? [];
    return {
      type,
      charset: charset.toLowerCase(),
      body: /^Content-Transfer-Encoding: quoted-printable/im.test(headers)
        ? decodeQuotedPrintable(body).toString('utf8')
        : body,
    };
  });
}

const WIRE: [string, (service: EmailService) => Promise<unknown>, string, string[], string][] = [
  [
    'verification',
    (service) => service.sendVerificationEmail(ADDRESS, 'token-ficticio', NAME),
    'Verifique seu e-mail - Farol dos Leilões',
    ['text/html'],
    'verifique seu e-mail clicando no botão abaixo',
  ],
  [
    'password reset',
    (service) => service.sendPasswordResetEmail(ADDRESS, 'token-ficticio', NAME),
    'Redefinir Senha - Farol dos Leilões',
    ['text/html'],
    'Se você não solicitou a redefinição de senha',
  ],
  [
    'support confirmation',
    (service) =>
      service.sendSupportConfirmationEmail({
        ...support,
        to: ADDRESS,
      }),
    'Recebemos sua solicitação de suporte FL-2026-000001 - Farol dos Leilões',
    ['text/plain', 'text/html'],
    'Nossa equipe responde por e-mail',
  ],
  [
    'support notice',
    (service) => service.sendSupportNoticeEmail({ ...notice, to: 'suporte@example.test' }),
    '[Suporte] Nova solicitação FL-2026-000001',
    ['text/plain', 'text/html'],
    'Nova solicitação de suporte',
  ],
  [
    'reminder',
    (service) =>
      service.sendReminderEmail(ADDRESS, {
        userName: NAME,
        auctionTitle: null,
        auctionCode: 'A-1',
        auctionCity: null,
        auctionState: null,
        round: null,
        description: null,
        sendAt: new Date('2026-12-15T13:00:00Z'),
      }),
    'Lembrete: leilão A-1 - Farol dos Leilões',
    ['text/html'],
    'Você recebeu este e-mail porque configurou um lembrete no Farol dos Leilões.',
  ],
  [
    'payment failed',
    (service) => service.sendPaymentFailedEmail(ADDRESS, NAME),
    'Falha no pagamento do plano - Farol dos Leilões',
    ['text/html'],
    'Este e-mail foi enviado automaticamente, por favor não responda.',
  ],
  [
    'import alert',
    (service) => service.sendImportAlertEmail(ADDRESS, alert),
    'Importação do Caixa: falhou em 23/11/2026 - Farol dos Leilões',
    ['text/html'],
    'Este e-mail foi enviado automaticamente, por favor não responda.',
  ],
];

describe.each(WIRE)(
  'the %s email on the wire (#136, BR-003-22)',
  (_kind, send, subject, types, phrase) => {
    it('has its pt-BR subject and UTF-8 parts that keep the accents', async () => {
      const raw = await compose(send);
      const parts = textParts(raw);

      expect(subjectOf(raw)).toBe(subject);
      expect(parts.map((part) => [part.type, part.charset])).toEqual(
        types.map((type) => [type, 'utf-8']),
      );
      expect(parts[parts.length - 1]?.body).toContain('<html lang="pt-BR">');
      for (const part of parts) expect(part.body).toContain(phrase);
    });
  },
);

// BR-007-21: the reminder's link is the property's page on the site, with the code URL-encoded.
describe('the reminder email property link (BR-007-21)', () => {
  it('links to the property page under the test FRONTEND_URL, the code URL-encoded', async () => {
    const frontendUrl = testConfigService().get('FRONTEND_URL', { infer: true });
    const raw = await compose((service) =>
      service.sendReminderEmail(ADDRESS, {
        userName: NAME,
        auctionTitle: null,
        auctionCode: 'A 1/2',
        auctionCity: null,
        auctionState: null,
        round: null,
        description: null,
        sendAt: new Date('2026-12-15T13:00:00Z'),
      }),
    );
    const html = textParts(raw)
      .map((part) => part.body)
      .join('\n');

    expect(html).toContain(`href="${frontendUrl}/auction/A%201%2F2"`);
  });
});
