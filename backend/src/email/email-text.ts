// The server's one file of e-mail wording in pt-BR (SPEC-008 BR-008-34, DS-20, ADR-008): what the
// product writes in a message the API composes lives here, so it is approved and checked in one place.
//
// The wording is the owner's, approved on 2026-12-25: change none of it without a new approval.
// `{name}` marks a value the message fills in. Only what is under `unapproved` has no approved
// wording: each of those entries is a PLACEHOLDER that names the rule it serves, never final or
// draft wording, and the digest stays switched off (DIGEST_ENABLED) while any is left.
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
  // Why the property is in the message, when it is followed in one way.
  reasons: {
    favorite: 'Você acompanha porque: está nos seus favoritos',
    filter: 'Você acompanha porque: filtro "{name}"',
  },
  more: 'Mostrando {shown} de {total}. Ver todos: {link}',
  footer: 'Você recebe este e-mail porque tem favoritos ou filtros salvos com alerta ligado.',
  preferences: 'Ajustar preferências: {link}',
  unsubscribe: 'Não quero mais receber este resumo: {link}',
  // NOT APPROVED YET.
  unapproved: {
    // Followed in more than one way: a favorite and a filter, or several filters.
    severalReasons: {
      line: 'BR-008-12 reasons {reasons}',
      favorite: 'BR-008-12 reason favorite',
      filter: 'BR-008-12 reason filter {name}',
    },
    // A change of dates that leaves two or more to tell, or none.
    notOneNewDate: 'BR-008-18 new date {date}',
    // A change of modality or round with a side that has no name.
    unnamedModalityOrRound: 'BR-008-18 modality or round changed {from} {to}',
  },
} as const;
