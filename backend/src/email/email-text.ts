// The server's one file of e-mail wording in pt-BR (SPEC-008 BR-008-34, DS-20, ADR-008): what the
// product writes in a message the API composes lives here, so it is approved and checked in one place.
//
// The wording is the owner's, approved on 2026-12-25: change none of it without a new approval.
// `{name}` marks a value the message fills in (fill-text.ts).
import type { AlertOutcome, KnownReason } from '../auctions/domain/import-alert-content.js';
import type { PhaseModality } from '../auctions/domain/modality.js';

export const DIGEST_TEXT = {
  subject: 'Seu resumo de imóveis de {date}',
  heading: 'Seu resumo de imóveis de {date}',
  filterSection: 'Novidades no filtro "{name}"',
  followedSection: 'Mudanças nos imóveis que você acompanha',
  newItem: 'Novo',
  changes: {
    BECAME_UNAVAILABLE: 'Ficou indisponível',
    RETURNED: 'Voltou a ficar disponível',
    PRICE_DROPPED: 'Preço caiu de {from} para {to}',
    STARTED_FINANCING: 'Passou a aceitar financiamento',
    STARTED_FGTS: 'Passou a aceitar FGTS',
    MODALITY_OR_ROUND_CHANGED: 'Modalidade ou etapa mudou: de {from} para {to}',
    NEW_DATE: 'Nova data: {date} (horário de Brasília)',
  },
  // The name of each modality a change tells, keyed by the stored code.
  modalities: {
    SFI_AUCTION: 'Leilão SFI',
    OPEN_BIDDING: 'Licitação Aberta',
    DIRECT_ONLINE_SALES: 'Venda Direta Online',
    ONLINE_SALES: 'Venda Online',
  } satisfies Record<PhaseModality, string>,
  // Said once when the modality or round has no nameable value before.
  modalityOrRoundNow: 'Modalidade ou etapa mudou: agora é {to}',
  // A change of dates that leaves no date to tell.
  dateChanged: 'Data alterada',
  // Why the property is in the message: every way it is followed, joined by "; ".
  reasons: 'Você acompanha porque: {reasons}',
  favoriteReason: 'está nos seus favoritos',
  filterReason: 'filtro "{name}"',
  // Words apart from their link: the html shows the phrase itself as the link, the text part writes
  // the address after it and a colon.
  showing: 'Mostrando {shown} de {total}.',
  seeAll: 'Ver todos',
  footer: 'Você recebe este e-mail porque tem favoritos ou filtros salvos com alerta ligado.',
  preferences: 'Ajustar preferências',
  unsubscribe: 'Não quero mais receber este resumo',
} as const;

/** The brand at the top of every HTML e-mail, as text in two weights (choice 17 of the boards). */
export const BRAND_TEXT = { strong: 'Farol', rest: 'dos Leilões' } as const;

/** The words of a property's short name, as the site writes it (board E4, choice 15). */
export const PROPERTY_NAME_TEXT = {
  typeIn: '{type} em {place}',
  propertyIn: 'Imóvel em {place}',
  propertyCode: 'Imóvel {code}',
} as const;

// SPEC-007 BR-007-21: the reminder of a date of a property (boards E2 and E10).
export const REMINDER_TEXT = {
  subject: 'Lembrete: leilão {code} - Farol dos Leilões',
  heading: 'Lembrete de leilão',
  intro: 'Este é um lembrete sobre um leilão que você marcou para acompanhar:',
  code: 'Código:',
  // The name of the round, as the property records it, then its date.
  round: '{round}:',
  // In place of the round, for a reminder set for a time and no round.
  fixedTime: 'Lembrete para:',
  date: '{date} (horário de Brasília)',
  note: 'Sua anotação:',
  button: 'Ver detalhes do leilão',
  footer: 'Você recebeu este e-mail porque configurou um lembrete no Farol dos Leilões.',
  preferences: 'Ajustar preferências',
  unsubscribe: 'Não quero mais receber lembretes por e-mail',
} as const;

// The wording of the account, support and payment e-mails (board E10).

/** Without a name to greet, the sentence stands alone. */
export const GREETING_TEXT = { named: 'Olá, {name}.', unnamed: 'Olá.' } as const;

/** Above the address the button opens, in the html. */
export const COPY_LINK_TEXT = 'Ou copie e cole o link abaixo no seu navegador:';

/**
 * On the automatic e-mails that send a person to the support, which take no reply (owner,
 * 2026-12-25). `{address}` is the support mailbox (SUPPORT_EMAIL).
 */
export const SUPPORT_CONTACT_TEXT =
  'Este é um e-mail automático, por favor não responda. Para falar com o suporte, escreva para {address}.';

export const VERIFICATION_TEXT = {
  subject: 'Verifique seu e-mail - Farol dos Leilões',
  heading: 'Verifique seu e-mail',
  thanks: 'Obrigado por se cadastrar no Farol dos Leilões.',
  ask: 'Para completar seu cadastro e ter acesso completo à plataforma, por favor verifique seu e-mail clicando no botão abaixo:',
  // The text part has no button to point at.
  askInText: 'Para completar seu cadastro e ter acesso completo à plataforma, abra o link abaixo:',
  button: 'Verificar e-mail',
  deadline: 'Este link expira em 24 horas.',
  ignore: 'Se você não criou uma conta no Farol dos Leilões, por favor ignore este e-mail.',
} as const;

export const PASSWORD_RECOVERY_TEXT = {
  subject: 'Redefinir senha - Farol dos Leilões',
  heading: 'Redefinir senha',
  received: 'Recebemos uma solicitação para redefinir a senha da sua conta no Farol dos Leilões.',
  ask: 'Clique no botão abaixo para criar uma nova senha:',
  askInText: 'Abra o link abaixo para criar uma nova senha:',
  button: 'Redefinir senha',
  deadline: 'Este link expira em 1 hora.',
  ignore:
    'Se você não solicitou a redefinição de senha, por favor ignore este e-mail. Sua senha permanecerá a mesma.',
} as const;

// SPEC-009 BR-009-07: the confirmation to the requester.
export const SUPPORT_CONFIRMATION_TEXT = {
  subject: 'Recebemos sua solicitação de suporte {protocol} - Farol dos Leilões',
  heading: 'Recebemos sua solicitação de suporte',
  protocolSentence: 'Seu número de protocolo é {protocol}. Guarde-o para qualquer acompanhamento.',
  // In the text part only: the protocol on a line of its own.
  protocol: 'Protocolo:',
  requestSubject: 'Assunto:',
  message: 'Sua mensagem:',
  answered: 'Nossa equipe responde por e-mail, fora do produto.',
  footer: 'Este e-mail foi enviado automaticamente para confirmar o registro da sua solicitação.',
} as const;

// SPEC-009 BR-009-10: the notice to the support team.
export const SUPPORT_NOTICE_TEXT = {
  subject: '[Suporte] Nova solicitação {protocol}',
  heading: 'Nova solicitação de suporte',
  protocol: 'Protocolo:',
  requester: 'Solicitante:',
  requestSubject: 'Assunto:',
  message: 'Mensagem:',
  footer: 'Responder a este e-mail responde ao solicitante.',
} as const;

// SPEC-012 BR-012-20: the owner of an office, when a renewal payment fails (issue #11, frame M4).
export const PAYMENT_FAILED_TEXT = {
  subject: 'Falha no pagamento do plano - Farol dos Leilões',
  heading: 'Não conseguimos cobrar a renovação do plano',
  notCharged:
    'A cobrança da renovação do plano do seu escritório no Farol dos Leilões não foi concluída. Vamos tentar de novo nos próximos dias.',
  update: 'Para evitar que o plano seja encerrado, atualize a forma de pagamento:',
  button: 'Atualizar forma de pagamento',
  meanwhile:
    'Enquanto a cobrança é tentada, o plano continua valendo e as jornadas em andamento seguem normalmente.',
  footer: 'Você recebe este aviso porque é titular do escritório. A equipe não é avisada.',
} as const;

// SPEC-011 BR-011-39: the colleague asked to take over an office (issue #11, frame M3).
export const OWNERSHIP_REQUEST_TEXT = {
  subject: 'Pedido para assumir a titularidade de {office} - Farol dos Leilões',
  heading: '{name} quer passar a titularidade a você',
  asked:
    '{name} pediu para passar a você a titularidade do escritório {office}. Quem é titular cuida da equipe e do plano.',
  plan: 'Se você aceitar, o cartão atual é removido e a renovação para. O plano vale até o fim do período já pago, e você cadastra o seu cartão para continuar.',
  // In place of `plan`, once the office's plan has ended.
  planEnded:
    'O plano do escritório terminou. Se você aceitar, pode assinar um novo com o seu cartão.',
  button: 'Ver pedido',
  deadline: 'O pedido vale até {date}. Se você não responder, nada muda.',
  footer: 'Você recebe este aviso porque faz parte do escritório.',
  // For `{name}` when the owner's account has no name that can be shown, or one with a link, an address
  // or a phone number. Not on the frame.
  noName: 'O titular',
} as const;

// SPEC-004 BR-004-29: the alert every platform admin gets when the Caixa import ends badly (board
// E9). Outcomes and reasons are keyed by the codes of the run
// (auctions/domain/import-alert-content.ts): fixed sentences, never an exception's message (SC-15).
export const IMPORT_ALERT_TEXT = {
  subject: 'Importação da Caixa: {outcome} em {date} - Farol dos Leilões',
  heading: 'Importação da Caixa: {outcome}',
  day: 'Dia (horário de Brasília):',
  result: 'Resultado:',
  reason: 'Motivo:',
  unchanged:
    'Os dados dos imóveis e o horário da última atualização ficaram como estavam antes, exceto quando o resultado diz que a lista foi aplicada.',
  codes: 'Códigos da execução (para consultar o registro e o runbook):',
  // In place of the codes of a run that recorded none. The mark is carried over from the earlier
  // template; it is not wording from the approved list.
  noCodes: '-',
  footer: 'Todos os administradores recebem este aviso, uma vez por execução.',
  outcomes: {
    FAILED: 'Falhou',
    REJECTED_LIST: 'Lista rejeitada',
    NO_NEW_LIST: 'Sem lista nova em dia útil',
    COLLECTION_BLOCKED: 'Coleta de detalhes bloqueada',
  } satisfies Record<AlertOutcome, string>,
  reasons: {
    LIST_BLOCKED:
      'A Caixa bloqueou o acesso à lista (proteção contra acesso automatizado). O sistema não tenta de novo no mesmo dia, para não insistir.',
    LIST_UNREACHABLE:
      'Não foi possível obter a lista da Caixa durante o dia: o site não respondeu, demorou demais ou devolveu um erro.',
    NO_ATTEMPT:
      'Nenhuma tentativa de importação foi feita neste dia útil até o horário limite: o sistema estava parado ou a importação estava desligada.',
    APPLY_FAILED:
      'Uma lista nova foi validada, mas não pôde ser aplicada ao catálogo. Nenhum imóvel foi marcado como indisponível.',
    NO_NEW_LIST:
      'A Caixa não publicou uma lista mais nova que a última aplicada até o horário limite de um dia útil.',
    UNRECOGNISED_LAYOUT: 'A lista baixada não tem o formato esperado (cabeçalho não reconhecido).',
    MISSING_COLUMNS: 'A lista baixada não tem todas as colunas esperadas.',
    NO_GENERATION_DATE: 'A lista baixada não informa a data de geração.',
    MALFORMED_CSV:
      'A lista baixada não é um CSV bem formado (aspas sem fechar ou linhas com número de colunas diferente do cabeçalho): provavelmente está corrompida ou incompleta.',
    GENERATION_DATE_IN_FUTURE:
      'A data de geração da lista é posterior a amanhã, o que indica erro.',
    EMPTY_LIST: 'A lista baixada não tem imóveis.',
    TOO_MANY_ROWS_WITHOUT_CODE:
      'Muitas linhas da lista não têm o número do imóvel: a coluna do número pode ter mudado.',
    UNREADABLE_PRICES:
      'Muitas linhas da lista têm preço ou avaliação em um formato que o sistema não lê.',
    TRUNCATED_LIST:
      'A lista baixada tem bem menos imóveis que a última aplicada: provavelmente está incompleta.',
    COLLECTION_BLOCKED:
      'A lista foi aplicada, mas a Caixa bloqueou a coleta das páginas de detalhes, que parou neste dia.',
  } satisfies Record<KnownReason, string>,
  // For a run whose codes the catalogue does not know.
  unknownReason: 'Motivo fora do catálogo: veja os códigos abaixo e os registros da execução.',
} as const;
