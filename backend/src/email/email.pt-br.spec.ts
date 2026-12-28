// #136 / BR-003-18, BR-003-22, SPEC-008 BR-008-34: every email the API sends is correct pt-BR
// ("e-mail", accents, <html lang="pt-BR">) and reaches the wire as UTF-8. The wording of the account,
// support and payment e-mails is pinned here in both parts, as board E10 approved it and as
// EmailService sends it; each message is then composed by nodemailer itself (stream transport,
// nothing leaves the process, TS-07). The reminder's variations are covered by
// reminder.template.spec.ts (board E2) and the import alert's copy by
// import-alert.template.spec.ts; their subject and wire form are pinned here. Fake values only
// (TS-27).
import * as nodemailer from 'nodemailer';
import { parse } from 'parse5';
import { describe, expect, it } from 'vitest';
import { testConfigService } from '../../test/support/test-env.js';
import { attributeOf, elementsOf, hasClass, textOf } from '../common/html/html-tree.js';
import { EmailService, type ReminderEmailInput } from './email.service.js';
import { SmtpMailer } from './smtp-mailer.js';
import { FakeClock } from '../../test/fakes/fake-clock.js';
import { FakeMailer } from '../../test/fakes/fake-mailer.js';
import { InstantSleeper } from '../../test/fakes/instant-sleeper.js';
import type { MailMessage } from './mailer.js';

const NAME = 'Fulana Ficticia';
const ADDRESS = 'fulana.ficticia@example.test';
const SITE = 'http://localhost:3001';
// The shape of the tokens auth.service.ts makes (32 random bytes, hex).
const TOKEN = '0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0';
const VERIFY = `${SITE}/verify-email/${TOKEN}`;
const RESET = `${SITE}/reset-password/${TOKEN}`;
const PLAN = `${SITE}/office/plan`;
const support = {
  protocol: 'FL-2026-000001',
  subject: 'Assunto ficticio',
  message: 'Linha um ficticia\nLinha dois ficticia',
};
const notice = { ...support, requesterName: NAME, requesterEmail: ADDRESS };
const alert = {
  date: '23/11/2026',
  outcome: 'FAILED' as const,
  reason: 'LIST_BLOCKED' as const,
  codes: ['LIST_BLOCKED'],
};

// The address is the SUPPORT_EMAIL of testEnv().
const SUPPORT_LINE =
  'Este é um e-mail automático, por favor não responda. Para falar com o suporte, escreva para suporte-ficticio@example.test.';
const COPY_LINK = 'Ou copie e cole o link abaixo no seu navegador:';

const reminder: ReminderEmailInput = {
  userName: NAME,
  addressConfirmed: true,
  property: {
    code: 'A-1',
    propertyType: 'Casa',
    address: { neighborhood: 'Lagoa Nova', city: 'Natal', state: 'RN' },
  },
  round: { label: '2º Leilão', dateAt: new Date('2027-02-10T13:00:00Z') },
  description: 'Anotacao ficticia',
  sendAt: new Date('2027-02-09T13:00:00Z'),
  unsubscribe: {
    headerUrl: 'http://localhost:3001/api/unsubscribe/exemplo',
    pageUrl: 'http://localhost:3001/avisos/cancelar#exemplo',
  },
};
const PROPERTY = `${SITE}/auction/A-1`;
const PREFERENCES = `${SITE}/profile/notifications`;
const UNSUBSCRIBE = `${SITE}/avisos/cancelar#exemplo`;

/** What EmailService hands to the sender. */
async function sent(send: (service: EmailService) => Promise<unknown>): Promise<MailMessage> {
  const mailer = new FakeMailer();
  await send(new EmailService(testConfigService(), mailer));
  const [message] = mailer.sent;
  if (!message) throw new Error('nothing was sent');
  return message;
}

/** The heading, paragraphs, links and grey boxes of an html body, in document order. */
function blocks(html: string): string[] {
  return elementsOf(parse(html))
    .filter((element) => ['h1', 'p', 'a'].includes(element.tagName) || hasClass(element, 'e-box'))
    .map((element) => textOf(element).trim());
}

const linksOf = (html: string) =>
  elementsOf(parse(html))
    .filter((element) => element.tagName === 'a')
    .map((element) => attributeOf(element, 'href'));

interface Copy {
  kind: string;
  send: (service: EmailService) => Promise<unknown>;
  subject: string;
  html: string[];
  links: string[];
  text: string[];
}

const COPY: Copy[] = [
  {
    kind: 'verification',
    send: (service) => service.sendVerificationEmail(ADDRESS, TOKEN, NAME),
    subject: 'Verifique seu e-mail - Farol dos Leilões',
    html: [
      'Verifique seu e-mail',
      'Olá.',
      'Obrigado por se cadastrar no Farol dos Leilões.',
      'Para completar seu cadastro e ter acesso completo à plataforma, por favor verifique seu e-mail clicando no botão abaixo:',
      'Verificar e-mail',
      COPY_LINK,
      VERIFY,
      'Este link expira em 24 horas.',
      'Se você não criou uma conta no Farol dos Leilões, por favor ignore este e-mail.',
      SUPPORT_LINE,
    ],
    links: [VERIFY],
    text: [
      'Verifique seu e-mail',
      '',
      'Olá.',
      '',
      'Obrigado por se cadastrar no Farol dos Leilões.',
      '',
      'Para completar seu cadastro e ter acesso completo à plataforma, abra o link abaixo:',
      VERIFY,
      '',
      'Este link expira em 24 horas.',
      '',
      'Se você não criou uma conta no Farol dos Leilões, por favor ignore este e-mail.',
      SUPPORT_LINE,
      '',
    ],
  },
  {
    kind: 'password recovery',
    send: (service) => service.sendPasswordResetEmail(ADDRESS, TOKEN, NAME, true),
    subject: 'Redefinir senha - Farol dos Leilões',
    html: [
      'Redefinir senha',
      `Olá, ${NAME}.`,
      'Recebemos uma solicitação para redefinir a senha da sua conta no Farol dos Leilões.',
      'Clique no botão abaixo para criar uma nova senha:',
      'Redefinir senha',
      COPY_LINK,
      RESET,
      'Este link expira em 1 hora.',
      'Se você não solicitou a redefinição de senha, por favor ignore este e-mail. Sua senha permanecerá a mesma.',
      SUPPORT_LINE,
    ],
    links: [RESET],
    text: [
      'Redefinir senha',
      '',
      `Olá, ${NAME}.`,
      '',
      'Recebemos uma solicitação para redefinir a senha da sua conta no Farol dos Leilões.',
      '',
      'Abra o link abaixo para criar uma nova senha:',
      RESET,
      '',
      'Este link expira em 1 hora.',
      '',
      'Se você não solicitou a redefinição de senha, por favor ignore este e-mail. Sua senha permanecerá a mesma.',
      SUPPORT_LINE,
      '',
    ],
  },
  {
    kind: 'reminder',
    send: (service) => service.sendReminderEmail(ADDRESS, reminder),
    subject: 'Lembrete: leilão A-1 - Farol dos Leilões',
    html: [
      'Lembrete de leilão',
      `Olá, ${NAME}.`,
      'Este é um lembrete sobre um leilão que você marcou para acompanhar:',
      // The property card: the box, then its three lines.
      'Casa em Lagoa Nova, Natal/RNCódigo: A-12º Leilão: 10/02/2027 10:00 (horário de Brasília)',
      'Casa em Lagoa Nova, Natal/RN',
      'Código: A-1',
      '2º Leilão: 10/02/2027 10:00 (horário de Brasília)',
      'Sua anotação:Anotacao ficticia',
      'Ver detalhes do leilão',
      'Você recebeu este e-mail porque configurou um lembrete no Farol dos Leilões.',
      'Ajustar preferências', // the paragraph
      'Ajustar preferências', // and its link
      'Não quero mais receber lembretes por e-mail',
      'Não quero mais receber lembretes por e-mail',
      SUPPORT_LINE,
    ],
    links: [PROPERTY, PREFERENCES, UNSUBSCRIBE],
    text: [
      'Lembrete de leilão',
      '',
      `Olá, ${NAME}.`,
      '',
      'Este é um lembrete sobre um leilão que você marcou para acompanhar:',
      '',
      'Casa em Lagoa Nova, Natal/RN',
      'Código: A-1',
      '2º Leilão: 10/02/2027 10:00 (horário de Brasília)',
      '',
      'Sua anotação: Anotacao ficticia',
      '',
      `Ver detalhes do leilão: ${PROPERTY}`,
      '',
      'Você recebeu este e-mail porque configurou um lembrete no Farol dos Leilões.',
      `Ajustar preferências: ${PREFERENCES}`,
      `Não quero mais receber lembretes por e-mail: ${UNSUBSCRIBE}`,
      SUPPORT_LINE,
      '',
    ],
  },
  {
    kind: 'support confirmation',
    send: (service) => service.sendSupportConfirmationEmail({ ...support, to: ADDRESS }),
    subject: 'Recebemos sua solicitação de suporte FL-2026-000001 - Farol dos Leilões',
    html: [
      'Recebemos sua solicitação de suporte',
      'Seu número de protocolo é FL-2026-000001. Guarde-o para qualquer acompanhamento.',
      'Assunto: Assunto ficticio',
      'Sua mensagem:',
      'Linha um ficticiaLinha dois ficticia',
      'Nossa equipe responde por e-mail, fora do produto.',
      'Este e-mail foi enviado automaticamente para confirmar o registro da sua solicitação.',
    ],
    links: [],
    text: [
      'Recebemos sua solicitação de suporte',
      '',
      'Seu número de protocolo é FL-2026-000001. Guarde-o para qualquer acompanhamento.',
      'Protocolo: FL-2026-000001',
      'Assunto: Assunto ficticio',
      '',
      'Sua mensagem:',
      '> Linha um ficticia',
      '> Linha dois ficticia',
      '',
      'Nossa equipe responde por e-mail, fora do produto.',
      '',
      'Este e-mail foi enviado automaticamente para confirmar o registro da sua solicitação.',
      '',
    ],
  },
  {
    kind: 'support notice',
    send: (service) => service.sendSupportNoticeEmail({ ...notice, to: 'suporte@example.test' }),
    subject: '[Suporte] Nova solicitação FL-2026-000001',
    html: [
      'Nova solicitação de suporte',
      'Protocolo: FL-2026-000001',
      `Solicitante: ${NAME} (${ADDRESS})`,
      'Assunto: Assunto ficticio',
      'Mensagem:',
      'Linha um ficticiaLinha dois ficticia',
      'Responder a este e-mail responde ao solicitante.',
    ],
    links: [],
    text: [
      'Nova solicitação de suporte',
      '',
      'Protocolo: FL-2026-000001',
      `Solicitante: ${NAME} (${ADDRESS})`,
      'Assunto: Assunto ficticio',
      '',
      'Mensagem:',
      '> Linha um ficticia',
      '> Linha dois ficticia',
      '',
      'Responder a este e-mail responde ao solicitante.',
      '',
    ],
  },
  {
    kind: 'payment failed',
    send: (service) => service.sendPaymentFailedEmail(ADDRESS, NAME, true),
    subject: 'Falha no pagamento do plano - Farol dos Leilões',
    html: [
      'Não conseguimos cobrar a renovação do plano',
      `Olá, ${NAME}.`,
      'A cobrança da renovação do plano do seu escritório no Farol dos Leilões não foi concluída. Vamos tentar de novo nos próximos dias.',
      'Para evitar que o plano seja encerrado, atualize a forma de pagamento:',
      'Atualizar forma de pagamento',
      COPY_LINK,
      PLAN,
      'Enquanto a cobrança é tentada, o plano continua valendo e as jornadas em andamento seguem normalmente.',
      'Você recebe este aviso porque é titular do escritório. A equipe não é avisada.',
      SUPPORT_LINE,
    ],
    links: [PLAN],
    text: [
      'Não conseguimos cobrar a renovação do plano',
      '',
      `Olá, ${NAME}.`,
      '',
      'A cobrança da renovação do plano do seu escritório no Farol dos Leilões não foi concluída. Vamos tentar de novo nos próximos dias.',
      '',
      'Para evitar que o plano seja encerrado, atualize a forma de pagamento:',
      PLAN,
      '',
      'Enquanto a cobrança é tentada, o plano continua valendo e as jornadas em andamento seguem normalmente.',
      '',
      'Você recebe este aviso porque é titular do escritório. A equipe não é avisada.',
      SUPPORT_LINE,
      '',
    ],
  },
];

// SPEC-011 BR-011-39: the approved text (issue #11, frame M3, 2026-12-27), with the frame's own example.
const OFFICE_PAGE = `${SITE}/office`;
const HANDOVER = {
  ownerName: 'Ana Souza',
  officeName: 'Assessoria Horizonte Leste',
  // 23:59 in Brasília: already the 20th in UTC.
  until: new Date('2027-01-20T02:59:00Z'),
  planEnded: false,
};
const HANDOVER_SUBJECT =
  'Pedido para assumir a titularidade de Assessoria Horizonte Leste - Farol dos Leilões';
const HANDOVER_PLAN =
  'Se você aceitar, o cartão atual é removido e a renovação para. O plano vale até o fim do período já pago, e você cadastra o seu cartão para continuar.';
const HANDOVER_PLAN_ENDED =
  'O plano do escritório terminou. Se você aceitar, pode assinar um novo com o seu cartão.';

for (const [kind, planEnded, plan] of [
  ['ownership request', false, HANDOVER_PLAN],
  ['ownership request, plan ended', true, HANDOVER_PLAN_ENDED],
] as const) {
  COPY.push({
    kind,
    send: (service) => service.sendOwnershipRequestEmail(ADDRESS, { ...HANDOVER, planEnded }),
    subject: HANDOVER_SUBJECT,
    html: [
      'Ana Souza quer passar a titularidade a você',
      'Olá.',
      'Ana Souza pediu para passar a você a titularidade do escritório Assessoria Horizonte Leste. Quem é titular cuida da equipe e do plano.',
      plan,
      'Ver pedido',
      'O pedido vale até 19/01/2027. Se você não responder, nada muda.',
      'Você recebe este aviso porque faz parte do escritório.',
      SUPPORT_LINE,
    ],
    links: [OFFICE_PAGE],
    text: [
      'Ana Souza quer passar a titularidade a você',
      '',
      'Olá.',
      '',
      'Ana Souza pediu para passar a você a titularidade do escritório Assessoria Horizonte Leste. Quem é titular cuida da equipe e do plano.',
      '',
      plan,
      '',
      `Ver pedido: ${OFFICE_PAGE}`,
      '',
      'O pedido vale até 19/01/2027. Se você não responder, nada muda.',
      '',
      'Você recebe este aviso porque faz parte do escritório.',
      SUPPORT_LINE,
      '',
    ],
  });
}

describe.each(COPY)('the $kind email (#136, BR-003-22, boards E3 to E8)', (copy) => {
  it('has the approved subject, which is also the title of a pt-BR UTF-8 document', async () => {
    const mail = await sent(copy.send);

    expect(mail.subject).toBe(copy.subject);
    expect(mail.html).toContain('<html lang="pt-BR">');
    expect(mail.html).toContain('<meta charset="utf-8">');
    const title = elementsOf(parse(mail.html ?? '')).find((element) => element.tagName === 'title');
    expect(title && textOf(title)).toBe(copy.subject);
  });

  it('says exactly this in the html, with these links and no other', async () => {
    const { html = '' } = await sent(copy.send);

    expect(blocks(html)).toEqual(copy.html);
    expect(linksOf(html)).toEqual(copy.links);
  });

  it('says exactly this in the text', async () => {
    const { text } = await sent(copy.send);

    expect(text).toBe(copy.text.join('\n'));
  });
});

describe('the greeting of a payment failure with no name (board E8)', () => {
  it.each([undefined, ''])('is "Olá." for the name %j', async (name) => {
    const { html = '', text } = await sent((service) =>
      service.sendPaymentFailedEmail(ADDRESS, name, true),
    );

    expect(blocks(html)[1]).toBe('Olá.');
    expect(text).toContain('\n\nOlá.\n\n');
  });
});

describe('the names in the ownership request email (SPEC-011)', () => {
  const mailOf = (over: Partial<typeof HANDOVER>) =>
    sent((service) => service.sendOwnershipRequestEmail(ADDRESS, { ...HANDOVER, ...over }));

  it.each(['', ' \n ', '\u200B\u3164'])(
    'with no name to show (%j), says "O titular" in both parts',
    async (ownerName) => {
      const { html = '', text = '', subject } = await mailOf({ ownerName });

      expect(subject).toBe(HANDOVER_SUBJECT);
      expect(blocks(html)[0]).toBe('O titular quer passar a titularidade a você');
      expect(blocks(html)[2]).toBe(
        'O titular pediu para passar a você a titularidade do escritório Assessoria Horizonte Leste. Quem é titular cuida da equipe e do plano.',
      );
      expect(text.split('\n')[0]).toBe('O titular quer passar a titularidade a você');
      expect(text.split('\n')[4]).toBe(blocks(html)[2]);
    },
  );

  // BR-011-03, BR-011-39: like the office's name, it is printed to another person.
  it.each([
    ['Ana https://conta.example/entrar', 'conta.example'],
    ['Ana www.conta.example', 'conta.example'],
    ['Ana conta.example', 'conta.example'],
    ['Ana conta\u200B.example', 'conta'],
    ['ana@conta.example', 'conta.example'],
    ['Ana 192.0.2.10', '192.0.2.10'],
    ['Ana (84) 90000-0000', '90000-0000'],
    ['Ana M.Souza', 'M.Souza'], // the shape of an address: with no space after the dot
  ])('says "O titular" in both parts for a name with a contact, %j', async (ownerName, part) => {
    const { html = '', text = '' } = await mailOf({ ownerName });

    for (const body of [blocks(html).join('\n'), text]) {
      expect(body).not.toContain(part);
      expect(body).toContain(
        'O titular pediu para passar a você a titularidade do escritório Assessoria Horizonte Leste.',
      );
    }
    expect(blocks(html)[0]).toBe('O titular quer passar a titularidade a você');
    expect(text.split('\n')[0]).toBe('O titular quer passar a titularidade a você');
  });

  it.each([
    'Ana M. Souza',
    'Ana Souza Jr.',
    "José d'Ávila",
    'A.B. Souza',
    'Dra. Ana Souza-Lima',
    'Ana Souza 2',
  ])('prints an ordinary name as it was typed, %j', async (ownerName) => {
    const { html = '', text = '' } = await mailOf({ ownerName });

    expect(blocks(html)[0]).toBe(`${ownerName} quer passar a titularidade a você`);
    expect(text.split('\n')[0]).toBe(`${ownerName} quer passar a titularidade a você`);
    expect(text.split('\n')[4]).toMatch(`${ownerName} pediu para passar a você`);
  });

  it('holds a name to one line of 120 characters, and reads no markup or placeholder in it', async () => {
    const { html = '', text = '' } = await mailOf({
      ownerName: `Ana\r\nBcc: x\u202E <b>{office}</b> ${'a'.repeat(200)}`,
    });

    const shown = `Ana Bcc: x <b>{office}</b> ${'a'.repeat(93)}`;
    expect(Array.from(shown)).toHaveLength(120);
    const heading = `${shown} quer passar a titularidade a você`;
    expect(text.split('\n')[0]).toBe(heading);
    expect(blocks(html)[0]).toBe(heading);
    expect(html).not.toContain('<b>');
    expect(text.split('\n')[4]).toBe(
      `${shown} pediu para passar a você a titularidade do escritório Assessoria Horizonte Leste. Quem é titular cuida da equipe e do plano.`,
    );
  });

  it('puts no line break of the office’s name in the subject', async () => {
    expect((await mailOf({ officeName: 'Azul\r\nBcc: x' })).subject).toBe(
      'Pedido para assumir a titularidade de Azul Bcc: x - Farol dos Leilões',
    );
  });
});

// The address of the line is the deployment's setting, a value like any other: escaped in the html.
describe.each([
  ['verification', (s: EmailService) => s.sendVerificationEmail(ADDRESS, TOKEN, NAME)],
  ['password recovery', (s: EmailService) => s.sendPasswordResetEmail(ADDRESS, TOKEN, NAME, true)],
  ['payment failed', (s: EmailService) => s.sendPaymentFailedEmail(ADDRESS, NAME, true)],
  ['reminder', (s: EmailService) => s.sendReminderEmail(ADDRESS, reminder)],
  ['ownership request', (s: EmailService) => s.sendOwnershipRequestEmail(ADDRESS, HANDOVER)],
])('the support address of the %s email', (_kind, send) => {
  it('is SUPPORT_EMAIL, as text in both parts and never a link', async () => {
    const mailer = new FakeMailer();
    await send(
      new EmailService(testConfigService({ SUPPORT_EMAIL: "d'equipe@example.test" }), mailer),
    );
    const { html = '', text } = mailer.sent[0] ?? {};

    expect(text).toContain("Para falar com o suporte, escreva para d'equipe@example.test.\n");
    expect(html).toContain('Para falar com o suporte, escreva para d&#39;equipe@example.test.</p>');
    expect(html).not.toContain('mailto:');
  });
});

describe.each([
  [
    'password recovery',
    (s: EmailService, confirmed: boolean) =>
      s.sendPasswordResetEmail(ADDRESS, TOKEN, NAME, confirmed),
  ],
  [
    'payment failed',
    (s: EmailService, confirmed: boolean) => s.sendPaymentFailedEmail(ADDRESS, NAME, confirmed),
  ],
])('the greeting of the %s email', (_kind, send) => {
  it.each([
    [true, `Olá, ${NAME}.`],
    [false, 'Olá.'],
  ])('with the address confirmed: %s, is "%s" in both parts', async (confirmed, line) => {
    const { html = '', text = '' } = await sent((service) => send(service, confirmed));

    expect(blocks(html)[1]).toBe(line);
    expect(text.split('\n')[2]).toBe(line);
    expect(`${html}${text}`.includes(NAME)).toBe(confirmed);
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
    ['text/plain', 'text/html'],
    'Obrigado por se cadastrar no Farol dos Leilões.',
  ],
  [
    'password reset',
    (service) => service.sendPasswordResetEmail(ADDRESS, 'token-ficticio', NAME, true),
    'Redefinir senha - Farol dos Leilões',
    ['text/plain', 'text/html'],
    'Se você não solicitou a redefinição de senha',
  ],
  [
    'support confirmation',
    (service) => service.sendSupportConfirmationEmail({ ...support, to: ADDRESS }),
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
    (service) => service.sendReminderEmail(ADDRESS, reminder),
    'Lembrete: leilão A-1 - Farol dos Leilões',
    ['text/plain', 'text/html'],
    'Você recebeu este e-mail porque configurou um lembrete no Farol dos Leilões.',
  ],
  [
    'payment failed',
    (service) => service.sendPaymentFailedEmail(ADDRESS, NAME, true),
    'Falha no pagamento do plano - Farol dos Leilões',
    ['text/plain', 'text/html'],
    'Você recebe este aviso porque é titular do escritório. A equipe não é avisada.',
  ],
  [
    'ownership request',
    (service) => service.sendOwnershipRequestEmail(ADDRESS, HANDOVER),
    HANDOVER_SUBJECT,
    ['text/plain', 'text/html'],
    'Se você não responder, nada muda.',
  ],
  [
    'import alert',
    (service) => service.sendImportAlertEmail(ADDRESS, alert),
    'Importação da Caixa: falhou em 23/11/2026 - Farol dos Leilões',
    ['text/plain', 'text/html'],
    'Todos os administradores recebem este aviso, uma vez por execução.',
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
      service.sendReminderEmail(ADDRESS, { ...reminder, property: { code: 'A 1/2' } }),
    );
    const html = textParts(raw)
      .map((part) => part.body)
      .join('\n');

    expect(html).toContain(`href="${frontendUrl}/auction/A%201%2F2"`);
  });
});

// #137: a token is a value put into an address like any other. The server's tokens are hex and read
// the same encoded; one that were not could not change which page the link opens.
describe.each([
  [
    'confirmation',
    'verify-email',
    (s: EmailService, token: string) => s.sendVerificationEmail(ADDRESS, token, NAME),
  ],
  [
    'password recovery',
    'reset-password',
    (s: EmailService, token: string) => s.sendPasswordResetEmail(ADDRESS, token, NAME, true),
  ],
])('the link of the %s email (#137)', (_kind, path, send) => {
  it('holds the token as one encoded segment of its page, in both parts', async () => {
    const { html = '', text } = await sent((service) => send(service, 'a/../b?c=1#d"'));
    const url = `${SITE}/${path}/a%2F..%2Fb%3Fc%3D1%23d%22`;

    expect(linksOf(html)).toEqual([url]);
    expect(text).toContain(`\n${url}\n`);
  });
});
