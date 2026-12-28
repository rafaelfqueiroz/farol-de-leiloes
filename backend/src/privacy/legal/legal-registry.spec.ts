// SPEC-010 BR-010-04, BR-010-06, BR-010-26 (TS-08): the published legal texts. A published version is
// never edited: every version in the registry is pinned below with its effective instant and the
// sha256 of its text, so an edit fails here and the fix is a NEW version (a new file, a new entry
// here), never a changed pin. The pins are literals on purpose (TS-04): they are what the version
// WAS when it was published, not what the code computes now.
import { describe, expect, it } from 'vitest';
import { getMetadataStorage } from 'class-validator';
import { PROFILE_EDITABLE } from '../../../test/support/profile-fields.js';
import { RegisterDto } from '../../auth/dto/register.dto.js';
import { currentVersion, VERSION_PATTERN } from '../domain/legal-versions.js';
import { contentHashOf, DRAFT_BANNER, publish } from './legal-document.js';
import { LEGAL_REGISTRY } from './registry.js';

/** type@version → the instant it takes effect and the sha256 (hex) of its text. */
const PINNED: Record<string, { effectiveAt: string; contentHash: string }> = {
  'terms@0.1': {
    effectiveAt: '2026-11-19T03:00:00.000Z',
    contentHash: 'e3564cd1706729ac3ce14b58f7024c8e8b0377a5c7db071ed68d9c18a3292ce9',
  },
  'privacy@0.1': {
    effectiveAt: '2026-11-19T03:00:00.000Z',
    contentHash: '7a51bfbd0cf9cf21ebd96aaadbaf34291101ac880163166c29960b8760072e14',
  },
  // #101: a DRAFT that never took effect: 0.3 superseded it (#269). Its date stays the far-future
  // placeholder, so it is never current or served.
  // Re-pinned for #250 (owner-approved, the draft is not in force): the phone's purpose and SMS.
  // Re-pinned for #381 (owner-approved, the draft is not in force): section 6, the WhatsApp consent
  // is not asked until the channel exists.
  'privacy@0.2': {
    effectiveAt: '2999-01-01T03:00:00.000Z',
    contentHash: 'ff736c906480aea323e38461ff0010c7b40601543abbba66460c47dbfd3f80f6',
  },
  // #269: published without the draft mark, by the owner's decision of 2026-12-27; it takes effect
  // at 00:00 in Brasília of 30/12/2026.
  'privacy@0.3': {
    effectiveAt: '2026-12-30T03:00:00.000Z',
    contentHash: 'f1853009f1ad5bfead299506c84d8373c27b8c3757fdfba2966dd2ba8648a8c0',
  },
};

const keyOf = (document: { type: string; version: string }) =>
  `${document.type}@${document.version}`;
const contentOf = (key: string) =>
  LEGAL_REGISTRY.find((document) => keyOf(document) === key)?.content ?? '';

/**
 * The privacy text in force at two instants: the day the suite runs, and the instant 0.3 takes
 * effect, so that 0.3 is checked before that day too. Both hold whatever the day is (TS-06).
 */
const PRIVACY_IN_FORCE = [
  ['today', new Date()],
  ['from 30/12/2026', new Date('2026-12-30T03:00:00.000Z')],
] as const;
const privacyInForceAt = (instant: Date) =>
  currentVersion('privacy', LEGAL_REGISTRY, instant)?.content ?? '';

/**
 * The versions published without the draft mark. Every other version is held as a draft outline:
 * a new one is a draft unless it is added here.
 */
const NOT_DRAFT: readonly string[] = ['privacy@0.3'];
const DRAFTS = LEGAL_REGISTRY.filter((document) => !NOT_DRAFT.includes(keyOf(document)));

describe('BR-010-04: a published legal text is never edited', () => {
  it('pins the effective instant and the hash of every published version', () => {
    const published = Object.fromEntries(
      LEGAL_REGISTRY.map((document) => [
        keyOf(document),
        { effectiveAt: document.effectiveAt.toISOString(), contentHash: document.contentHash },
      ]),
    );
    expect(published).toEqual(PINNED);
  });

  it('has no version that is not pinned, and no pin without its version', () => {
    expect(LEGAL_REGISTRY.map(keyOf).sort()).toEqual(Object.keys(PINNED).sort());
  });

  it('publishes each version once, with a dotted numeric version number', () => {
    const keys = LEGAL_REGISTRY.map(keyOf);
    expect(new Set(keys).size).toBe(keys.length);
    for (const document of LEGAL_REGISTRY) expect(document.version).toMatch(VERSION_PATTERN);
  });

  it('hashes everything the reader sees: the title, the banner and the content each change it', () => {
    const base = LEGAL_REGISTRY[0];
    if (!base) throw new Error('empty registry');
    const hash = (changes: Partial<typeof base>) => contentHashOf({ ...base, ...changes });
    expect(hash({})).toBe(base.contentHash);
    expect(hash({ title: `${base.title}!` })).not.toBe(base.contentHash);
    expect(hash({ banner: null })).not.toBe(base.contentHash);
    expect(hash({ content: `${base.content} ` })).not.toBe(base.contentHash);
    expect(hash({ version: '9.9' })).not.toBe(base.contentHash);
    expect(base.contentHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is frozen: publishing yields an immutable record', () => {
    const published = publish({ ...(LEGAL_REGISTRY[0] as (typeof LEGAL_REGISTRY)[number]) });
    expect(Object.isFrozen(published)).toBe(true);
    expect(Object.isFrozen(LEGAL_REGISTRY)).toBe(true);
  });
});

describe('BR-010-26: the placeholder texts say so', () => {
  it.each(DRAFTS.map((document) => [keyOf(document), document] as const))(
    '%s is marked as a draft pending legal review, in the banner and in the text',
    (_key, document) => {
      expect(document.draft).toBe(true);
      expect(document.banner).toBe('RASCUNHO — pendente de revisão jurídica');
      expect(DRAFT_BANNER).toBe(document.banner);
      expect(document.content).toContain(`**${DRAFT_BANNER}.**`);
    },
  );

  it('is an outline of topics, not legal prose: every bullet is a topic', () => {
    expect(DRAFTS.map(keyOf)).toEqual(
      expect.arrayContaining(['terms@0.1', 'privacy@0.1', 'privacy@0.2']),
    );
    for (const document of DRAFTS) {
      const bullets = document.content.split('\n').filter((line) => line.startsWith('- '));
      expect(bullets.length).toBeGreaterThan(5);
      for (const bullet of bullets) expect(bullet.startsWith('- Tópico:')).toBe(true);
    }
  });
});

describe('BR-010-26: a version published without the draft mark carries none of it', () => {
  it.each(NOT_DRAFT)('%s has no draft flag, banner or draft wording', (key) => {
    const document = LEGAL_REGISTRY.find((candidate) => keyOf(candidate) === key);
    expect(document?.draft).toBe(false);
    expect(document?.banner).toBeNull();
    for (const wording of [
      'RASCUNHO',
      'rascunho',
      'esqueleto',
      'pendente de revisão',
      'Tópico:',
      '[a definir',
      '[conferir',
      '[prazo',
    ]) {
      expect(document?.content).not.toContain(wording);
    }
  });
});

describe('BR-010-07: what the terms state (as topics)', () => {
  const terms = LEGAL_REGISTRY.find((document) => document.type === 'terms')?.content ?? '';

  it.each([
    ['the isolation guarantee between advisors', /isolamento entre assessores/i],
    [
      'platform-linked advisors getting no extra access (BR-002-22)',
      /vinculados à plataforma[^\n]*acesso adicional/,
    ],
    [
      'the roles of the platform, the advisor and the AI',
      /papel da plataforma[\s\S]*papel do assessor[\s\S]*inteligência artificial/i,
    ],
    ['that the platform does not place bids', /não dá lances/],
    ['that the platform does not make payments', /não realiza pagamentos/],
  ])('mentions %s', (_what, pattern) => {
    expect(terms).toMatch(pattern);
  });
});

describe.each(PRIVACY_IN_FORCE)(
  'BR-010-02: the purposes the privacy policy in force lists, %s (SECURITY.md §9)',
  (_when, instant) => {
    const privacy = privacyInForceAt(instant);

    it.each([
      'conta e acesso',
      'comprovação de aceite e de consentimentos',
      'funcionalidades usadas pela conta',
      'perfil de investidor',
      'gestão de aquisições',
      'documentos e fotos de jornadas',
      'terceiros presentes em documentos',
      'assinaturas de escritórios',
      'suporte',
      'registro de acesso administrativo',
      'sessões e segurança',
    ])('lists the purpose "%s"', (purpose) => {
      expect(privacy.toLowerCase()).toContain(purpose);
    });

    it('BR-010-27: states the WhatsApp consent as separate, optional, unticked and revocable', () => {
      // 0.1 words it for "o consentimento", 0.3 for "a escolha"
      expect(privacy).toMatch(
        /(separado dos termos e não marcado|separada dos termos e não marcada) por padrão/,
      );
      expect(privacy).toMatch(/retirar o consentimento a qualquer momento/);
    });
  },
);

describe.each(PRIVACY_IN_FORCE)(
  'BR-010-06: every field collected at sign-up and in the profile has a purpose, %s',
  (_when, instant) => {
    const privacy = privacyInForceAt(instant);
    /** The fields named in the first column of the policy's field-to-purpose table. */
    const tableFields = [...privacy.matchAll(/^\| `(\w+)` \|/gm)].map((match) => match[1]);

    /** What a sign-up request carries that is not data about the person (consent artefacts). */
    const CONSENT_ARTEFACTS = ['acceptTerms', 'termsVersion', 'privacyVersion', 'whatsappConsent'];

    const signUpFields = [
      ...new Set(
        getMetadataStorage()
          .getTargetValidationMetadatas(RegisterDto, '', true, false)
          .map((metadata) => metadata.propertyName),
      ),
    ].filter((field) => !CONSENT_ARTEFACTS.includes(field));

    it('maps every field of the sign-up request to a row of the table', () => {
      expect(signUpFields.sort()).toEqual(['email', 'name', 'password']);
      for (const field of signUpFields) expect(tableFields).toContain(field);
    });

    it('maps every field the account holder edits in the profile to a row of the table', () => {
      for (const field of PROFILE_EDITABLE) expect(tableFields).toContain(field);
    });

    it('has no row for a field that is not collected, and each field once', () => {
      expect([...tableFields].sort()).toEqual(['email', 'name', 'password', 'phone']);
    });
  },
);

describe('#269, SPEC-010 BR-010-05: privacy 0.3 takes effect at 00:00 in Brasília of 30/12/2026', () => {
  const inForceAt = (instant: string) =>
    currentVersion('privacy', LEGAL_REGISTRY, new Date(instant))?.version;

  it('leaves 0.1 in force until the last millisecond before', () => {
    expect(inForceAt('2026-12-30T02:59:59.999Z')).toBe('0.1');
  });

  it('is in force from that instant', () => {
    expect(inForceAt('2026-12-30T03:00:00.000Z')).toBe('0.3');
  });
});

describe('#269, SC-30: what privacy 0.3 says', () => {
  const text = contentOf('privacy@0.3');
  const lineStartingWith = (start: string) =>
    text.split('\n').find((line) => line.startsWith(start)) ?? '';

  it('names the AI and e-mail operators, the e-mail region and the availability monitor', () => {
    const operators = lineStartingWith('- Operadores —');
    expect(operators).toContain('Google Cloud — Vertex AI');
    expect(operators).toContain('Amazon SES');
    expect(lineStartingWith('- Envio de e-mail pelo Amazon SES')).toContain('`sa-east-1`');
    expect(lineStartingWith('- Monitoramento de disponibilidade')).toContain('UptimeRobot');
  });

  it('says Stripe receives the name, e-mail and id of the account that subscribes', () => {
    expect(lineStartingWith('- Cobrança das assinaturas —')).toContain(
      'o Stripe recebe o nome, o e-mail e o identificador da conta que contrata',
    );
  });

  const section = (number: number) =>
    text.split('\n## ').find((part) => part.startsWith(`${number}. `)) ?? '';

  it('BR-010-02, SPEC-009 BR-009-17: states the account status history, its reason and how long', () => {
    expect(section(2)).toContain(
      '- Situação da conta — quando um administrador desativa, reativa ou encerra uma conta, ficam registrados qual administrador, a ação, quando e o motivo escrito por ele. Base proposta: legítimo interesse (art. 7º, IX).',
    );
    expect(section(5)).toContain(
      '- Situação da conta — o histórico (quem fez, qual ação e quando) é mantido depois da exclusão da conta, com prazo ainda não definido; o motivo escrito é apagado com os dados da conta.',
    );
  });

  it('BR-010-09: does not call the export complete, and says what it leaves out', () => {
    expect(text).not.toContain('exportação completa');
    expect(section(7)).toContain(
      'o histórico de situação da conta e os motivos registrados não fazem parte da exportação.',
    );
  });

  it('BR-002-27: covers the account lookups of an admin, which need no support grant', () => {
    expect(lineStartingWith('- Registro de acesso administrativo —')).toContain(
      'qual administrador pesquisou contas (sem guardar o texto pesquisado) ou leu qual conta ou registro, sob qual concessão de suporte, quando houver, e quando',
    );
  });

  it('SPEC-004 BR-004-22: says copies of the matrículas are kept, and that only the analysis is off', () => {
    const matriculas = lineStartingWith('- Matrículas publicadas pela Caixa —');
    expect(matriculas).toContain('a plataforma guarda cópia da matrícula');
    expect(matriculas).toContain('contas com e-mail confirmado podem abri-la');
    expect(matriculas).toContain('enquanto existir o registro do imóvel');
    expect(lineStartingWith('- Terceiros presentes em documentos')).toContain(
      'análise desligada em produção até a validação jurídica',
    );
  });

  it('names neither OpenAI nor SMS', () => {
    expect(text).not.toBe('');
    expect(text).not.toMatch(/openai/i);
    expect(text).not.toContain('SMS');
  });

  it.each([
    ['offices and their members', '- Escritórios de assessoria e seus membros —'],
    ['what members see of each other', '- O que os membros de um escritório veem uns dos outros —'],
    ['invitations to an office', '- Convites para um escritório —'],
    ['the clients of an office', '- Clientes de um escritório —'],
    ['what an office sees of its client', '- O que um escritório vê do seu cliente —'],
  ])('has the topic of %s', (_what, start) => {
    expect(lineStartingWith(start)).not.toBe('');
  });

  it('BR-010-27: states section 6 as approved', () => {
    const section = text.split('\n## ').find((part) => part.startsWith('6. ')) ?? '';
    expect(section.split('\n').filter((line) => line !== '')).toEqual([
      '6. Consentimento para WhatsApp (BR-010-27)',
      '- A plataforma ainda não envia mensagens por WhatsApp e, enquanto o canal não existir, não pede este consentimento.',
      '- Respostas registradas antes do lançamento do canal não serão usadas para envio; são guardadas como comprovação e constam da exportação dos dados.',
      '- No lançamento, o consentimento será pedido como escolha própria, opcional, separada dos termos e não marcada por padrão; recusar não impedirá criar nem usar a conta.',
      '- O titular poderá retirar o consentimento a qualquer momento e, desde a retirada, nenhuma mensagem será enviada.',
      '- Consentir não liga nenhuma mensagem por si só; continuam necessários a escolha por evento e o telefone verificado.',
    ]);
  });
});

describe('#101, SC-30: privacy 0.2 names the AI provider before it receives data (draft, not in force)', () => {
  const v02 = LEGAL_REGISTRY.find((document) => keyOf(document) === 'privacy@0.2');
  const text = v02?.content ?? '';

  it('is published after 0.1, as a draft pending legal review', () => {
    expect(v02).toBeDefined();
    expect(v02?.draft).toBe(true);
    expect(v02?.banner).toBe(DRAFT_BANNER);
  });

  it('never takes effect: 0.3 superseded it, and its date stays in the far future', () => {
    // Dating this draft would make it the version in force and the one a sign-up records
    // (BR-010-04), in place of 0.3.
    expect(v02?.effectiveAt.getTime()).toBeGreaterThan(Date.UTC(2900, 0, 1));
  });

  it('names Google Cloud (Vertex AI) as the AI operator and no longer OpenAI', () => {
    expect(text).toContain('Google Cloud');
    expect(text).toContain('Vertex AI');
    expect(text).not.toMatch(/openai/i);
  });

  it('discloses the international transfer of the search text and leaves the mechanism open', () => {
    expect(text).toMatch(/busca por linguagem natural/i);
    expect(text).toMatch(/Estados Unidos/);
    expect(text).toMatch(/art\. 33/);
    expect(text).toMatch(/mecanismo[^\n]*\[a definir com o advogado\]/);
  });

  it('sends no document to the AI before the decision of #264', () => {
    expect(text).toMatch(/nenhum documento[^\n]*#264/i);
  });

  it('keeps the field-to-purpose table of 0.1 and every bullet a topic', () => {
    const fields = (content: string) => [...content.matchAll(/^\| `(\w+)` \|/gm)].map((m) => m[1]);
    const v01 = LEGAL_REGISTRY.find((document) => keyOf(document) === 'privacy@0.1');
    expect(fields(text)).toEqual(fields(v01?.content ?? ''));
    for (const bullet of text.split('\n').filter((line) => line.startsWith('- '))) {
      expect(bullet.startsWith('- Tópico:')).toBe(true);
    }
  });
});

describe('#250, SPEC-010 BR-010-06: privacy 0.2 states what the phone is for today', () => {
  const text = LEGAL_REGISTRY.find((document) => keyOf(document) === 'privacy@0.2')?.content ?? '';
  const lineStartingWith = (start: string) =>
    text.split('\n').find((line) => line.startsWith(start)) ?? '';

  it('names no SMS: there is no SMS channel', () => {
    expect(text).not.toBe('');
    expect(text).not.toContain('SMS');
  });

  it('gives the phone no reminder purpose and says nothing is sent to it today', () => {
    const phoneRow = lineStartingWith('| `phone` |');
    expect(phoneRow).not.toMatch(/lembrete/i);
    expect(phoneRow).toContain('Hoje a plataforma não envia mensagens a esse número');
  });

  it('lists WhatsApp among the operators only for when the channel is launched', () => {
    expect(lineStartingWith('- Tópico: operadores')).toContain(
      'e-mail, WhatsApp (quando o canal for lançado)',
    );
  });
});

describe('#381, SPEC-010 BR-010-27: privacy 0.2 says the WhatsApp consent is not asked yet', () => {
  const text = LEGAL_REGISTRY.find((document) => keyOf(document) === 'privacy@0.2')?.content ?? '';
  const section = text.split('\n## ').find((part) => part.startsWith('6. ')) ?? '';

  it('states section 6 as approved: not asked before the channel, earlier answers not used', () => {
    expect(section.split('\n').filter((line) => line !== '')).toEqual([
      '6. Consentimento para WhatsApp (BR-010-27)',
      '- Tópico: a plataforma ainda não envia mensagens por WhatsApp e, enquanto o canal não existir, não pede este consentimento.',
      '- Tópico: respostas registradas antes do lançamento do canal não serão usadas para envio; são guardadas como comprovação e constam da exportação dos dados.',
      '- Tópico: no lançamento, o consentimento será pedido como escolha própria, opcional, separada dos termos e não marcada por padrão; recusar não impedirá criar nem usar a conta.',
      '- Tópico: o titular poderá retirar o consentimento a qualquer momento e, desde a retirada, nenhuma mensagem será enviada.',
      '- Tópico: consentir não liga nenhuma mensagem por si só; continuam necessários a escolha por evento e o telefone verificado.',
    ]);
  });
});
