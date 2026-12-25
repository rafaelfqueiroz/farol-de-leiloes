// The server's one file of e-mail wording in pt-BR (SPEC-008 BR-008-34, DS-20, ADR-008): what the
// product writes in a message the API composes lives here, so it is approved and checked in one place.
//
// The wording is the owner's, approved on 2026-12-25: change none of it without a new approval.
// `{name}` marks a value the message fills in.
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
