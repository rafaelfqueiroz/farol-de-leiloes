// The crossing between stored auctions and the `Auction` code works with. Money is the reason it
// exists: `phases` and `currentPhase` are Mixed paths, so Mongoose casts nothing in them, and
// these functions are where a price becomes Decimal128 on the way in and Decimal on the way out
// (AR-17). Every writer of a phase goes through toStoredPhase; every reader through toAuction.
//
// Why not a Phase sub-schema (`{ _id: false }`) so Mongoose casts minimumPrice itself? Reads are
// `.lean()`, which bypasses casting, so this explicit reader is needed regardless, and a
// sub-schema would add nothing to the money path. It would change everything else about a phase:
// strict mode drops on save any field the sub-schema does not declare, `$set` casts every phase
// field, and the enums would start being validated against documents the importer wrote years
// ago. That is a schema change of its own, not part of #34's money contract step (AR-28).
import { fromDecimal128OrNull, toDecimal128OrNull } from '../common/money/decimal128.js';
import { isPrivateFileKey } from '../storage/storage.service.js';
import { isActive } from './domain/active.js';
import {
  priceWhileCurrent,
  currentRound,
  discountPercent,
  roundStandings,
  type Round,
} from './domain/rounds.js';
import type {
  ExpenseRule,
  PaymentMethod,
  StoredDocumentVersion,
  StoredPhase,
  StoredRound,
} from './schemas/auction.schema.js';
import type { Auction, AuctionRecord, Phase } from './interfaces/auction.interface.js';

/** A stored phase in code: its price as a Decimal. */
export function fromStoredPhase(stored: StoredPhase): Phase {
  return {
    modality: stored.modality,
    minimumPrice: fromDecimal128OrNull(stored.minimumPrice),
    phaseDates: stored.phaseDates,
    paymentMethods: stored.paymentMethods,
    expenseRules: stored.expenseRules,
  };
}

/** AR-17: a phase as written — its price as Decimal128, never a number. */
export function toStoredPhase(phase: Phase): StoredPhase {
  const stored: StoredPhase = {
    modality: phase.modality,
    minimumPrice: toDecimal128OrNull(phase.minimumPrice),
  };
  // The driver would store an undefined field as null; leave absent what was absent.
  if (phase.phaseDates !== undefined) stored.phaseDates = phase.phaseDates;
  if (phase.paymentMethods !== undefined) stored.paymentMethods = phase.paymentMethods;
  if (phase.expenseRules !== undefined) stored.expenseRules = phase.expenseRules;
  return stored;
}

/** A stored round in code: its price as a Decimal (AR-17); an absent date is open-ended. */
export function fromStoredRound(stored: StoredRound): Round {
  const round: Round = {
    label: stored.label,
    minimumPrice: fromDecimal128OrNull(stored.minimumPrice),
    date: stored.date ?? null,
  };
  const listPrice = fromDecimal128OrNull(stored.listPrice);
  if (listPrice !== null) round.listPrice = listPrice;
  return round;
}

/** AR-17: a round as written, its price as Decimal128. */
export function toStoredRound(round: Round): StoredRound {
  const stored: StoredRound = {
    label: round.label,
    minimumPrice: toDecimal128OrNull(round.minimumPrice),
    date: round.date,
  };
  const listPrice = toDecimal128OrNull(round.listPrice);
  if (listPrice !== null) stored.listPrice = listPrice;
  return stored;
}

/**
 * BR-005-22: a detail list of a property in three states. Unknown (null) while its details were
 * not collected; collected but Caixa published none ([]); else the values. The detail collection
 * writes only what the page stated, so a field it never wrote on a collected property is "none".
 * Written to the top level and mirrored into the phase; a legacy document may hold only the
 * mirror, so a known value is never hidden.
 */
function detailList<T>(
  top: readonly T[] | null | undefined,
  mirrored: readonly T[] | undefined,
  collected: boolean,
): T[] | null {
  const value = top != null && top.length > 0 ? top : mirrored;
  if (value !== undefined && value.length > 0) return [...value];
  return collected ? [] : null;
}

/** The latest stored version of a document kind (versions are oldest first, BR-004-30). */
function latestRetrieval(
  versions: readonly StoredDocumentVersion[] | undefined,
  kind: StoredDocumentVersion['kind'],
): Date | null {
  const ofKind = (versions ?? []).filter((version) => version.kind === kind);
  return ofKind[ofKind.length - 1]?.retrievedAt ?? null;
}

/**
 * The `Auction` of a stored record, lean or hydrated. `now` (AR-24) is the instant the read
 * happens: whether the property is active, its current price and its discount are computed
 * against it, never stored (BR-004-13, BR-004-14, BR-004-16, DL-004-06, DL-004-07).
 */
export function toAuction(doc: AuctionRecord, now: Date): Auction {
  const phases = (doc.phases ?? []).map(fromStoredPhase);

  // Compute URLs from file objects (prefer publicUrl, fallback to originalUrl)
  const imageUrl = doc.image?.publicUrl ?? doc.image?.originalUrl ?? null;
  // BR-004-22, BR-005-28, SC-18: a matrícula names people, so no response carries a URL for it. A
  // private copy is linked per request (AuctionDocumentsService.issueMatriculaLink). Any other
  // stored reference (a legacy public-bucket copy, or Caixa's own link) is withheld: the API does
  // not link it and the page says so (BR-005-21). Withheld needs a real copy or link: an empty
  // record is none.
  const privateMatricula = isPrivateFileKey(doc.matricula?.storageKey);
  const hasMatriculaReference = [
    doc.matricula?.storageKey,
    doc.matricula?.publicUrl,
    doc.matricula?.originalUrl,
  ].some((value) => typeof value === 'string' && value.trim() !== '');
  const withheldMatricula = !privateMatricula && hasMatriculaReference;
  const photoUrls = (doc.photos ?? []).flatMap((photo) =>
    photo.publicUrl === undefined ? [] : [photo.publicUrl],
  );

  const rounds = (doc.rounds ?? []).map(fromStoredRound);
  const available = doc.available ?? true;
  const appraisalPrice = fromDecimal128OrNull(doc.appraisalPrice);
  const currentPhase = doc.currentPhase
    ? fromStoredPhase(doc.currentPhase)
    : (phases[phases.length - 1] ?? null);
  // One current round for the price, the standings and `currentRound`: `roundStandings` marks the
  // current one by identity, so it must be an element of the SAME `rounds` array.
  const current = currentRound(rounds, now);
  const price = priceWhileCurrent(current, currentPhase?.minimumPrice ?? null);
  const collected = doc.detailsCollectedAt != null;
  const editalUrl = doc.edital?.publicUrl ?? null;

  return {
    code: doc.code,
    title: doc.title ?? null,
    address: doc.address ?? null,
    appraisalPrice,
    phases,
    currentPhase,
    propertyType: doc.propertyType ?? null,
    rounds,
    roundStandings: roundStandings(rounds, now, current),
    currentRound: current,
    paymentMethods: detailList<PaymentMethod>(
      doc.paymentMethods,
      currentPhase?.paymentMethods,
      collected,
    ),
    expenseRules: detailList<ExpenseRule>(doc.expenseRules, currentPhase?.expenseRules, collected),
    documents: {
      edital: {
        available: editalUrl !== null,
        url: editalUrl,
        retrievedAt: latestRetrieval(doc.documentVersions, 'EDITAL'),
      },
      matricula: {
        available: privateMatricula,
        withheld: withheldMatricula,
        retrievedAt: latestRetrieval(doc.documentVersions, 'MATRICULA'),
      },
    },
    occupancy: doc.occupancy ?? null,
    listSeenAt: doc.listSeenAt ?? null,
    detailsCollectedAt: doc.detailsCollectedAt ?? null,
    detailsUrl: doc.detailsUrl ?? null,
    imageUrl,
    photoUrls,
    // BR-004-30: the property's current edital, our copy; null while none was kept.
    editalUrl,
    description: doc.description ?? null,
    fulfilled: doc.fulfilled ?? false,
    available,
    active: isActive({ available, rounds }, now),
    currentMinimumPrice: price,
    discountPercent: discountPercent(appraisalPrice, price),
    updatedAt: doc.updatedAt,
  };
}
