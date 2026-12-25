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
  more: 'Mostrando {shown} de {total}. Ver todos: {link}',
  footer: 'Você recebe este e-mail porque tem favoritos ou filtros salvos com alerta ligado.',
  preferences: 'Ajustar preferências: {link}',
  unsubscribe: 'Não quero mais receber este resumo: {link}',
} as const;

/** The brand at the top of every HTML e-mail, as text in two weights (choice 17 of the boards). */
export const BRAND_TEXT = { strong: 'Farol', rest: 'dos Leilões' } as const;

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
