// The server's one file of e-mail wording in pt-BR (SPEC-008 BR-008-34, DS-20, ADR-008): what the
// product writes in a message the API composes lives here, so it is approved and checked in one place.
//
// NOT APPROVED YET: every entry below is a PLACEHOLDER that names the rule it serves, never final or
// draft wording. `{name}` marks a value the message fills in; keep those when writing the text. The
// digest stays switched off (DIGEST_ENABLED) until the text is approved.
import type { PhaseModality } from '../auctions/domain/modality.js';

export const DIGEST_TEXT = {
  subject: 'BR-008-27 subject {date}',
  heading: 'BR-008-27 heading {date}',
  filterSection: 'BR-008-27 filter section {name}',
  followedSection: 'BR-008-27 followed changes section',
  newItem: 'BR-008-16 new',
  changes: {
    BECAME_UNAVAILABLE: 'BR-008-18 became unavailable',
    RETURNED: 'BR-008-18 available again',
    PRICE_DROPPED: 'BR-008-18 price dropped {from} {to}',
    STARTED_FINANCING: 'BR-008-18 accepts financing',
    STARTED_FGTS: 'BR-008-18 accepts FGTS',
    MODALITY_OR_ROUND_CHANGED: 'BR-008-18 modality or round changed {from} {to}',
    NEW_DATE: 'BR-008-18 new date {date}',
  },
  // The name of each modality a change tells, keyed by the stored code.
  modalities: {
    SFI_AUCTION: 'BR-008-34 modality sfi-auction',
    OPEN_BIDDING: 'BR-008-34 modality open-bidding',
    DIRECT_ONLINE_SALES: 'BR-008-34 modality direct-online-sales',
    ONLINE_SALES: 'BR-008-34 modality online-sales',
  } satisfies Record<PhaseModality, string>,
  reasons: 'BR-008-12 reasons {reasons}',
  favoriteReason: 'BR-008-12 reason favorite',
  filterReason: 'BR-008-12 reason filter {name}',
  more: 'BR-008-27 showing {shown} of {total} {link}',
  footer: 'BR-008-12 why received',
  preferences: 'BR-008-12 preferences {link}',
  unsubscribe: 'BR-008-12 unsubscribe {link}',
} as const;
