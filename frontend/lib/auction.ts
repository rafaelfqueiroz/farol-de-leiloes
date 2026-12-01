// The auction shapes the BFF returns (list, detail, favourites). One definition for every screen.
// AR-17: money is a string of reais ("1234.56") over JSON, never a number; `null` means Caixa did
// not publish an amount (BR-003-19), which is shown as "Não informado", never R$ 0,00.

export interface AuctionAddress {
  street?: string;
  neighborhood?: string;
  city?: string;
  state?: string;
  zipcode?: string;
}

export interface ExpenseRule {
  type: string;
  description: string;
}

/** @deprecated Legacy shape; the pages move to `AuctionRecord` and this goes with them (SPEC-005 part 3). */
export interface AuctionPhase {
  modality: string;
  /** Reais, e.g. "380000.00"; null when the phase has no minimum bid. */
  minimumPrice: string | null;
  /** An ISO instant. */
  date?: string;
  /** ISO instants. */
  phaseDates?: string[];
  paymentMethods?: string[];
  expenseRules?: ExpenseRule[];
}

/** @deprecated Use `AuctionRecord` (SPEC-005). Removed once no page reads it. */
export interface Auction {
  code: string;
  title: string;
  address: AuctionAddress;
  /** Reais, e.g. "500000.00"; null when Caixa did not publish one. */
  appraisalPrice: string | null;
  phases: AuctionPhase[];
  currentPhase?: AuctionPhase;
  detailsUrl?: string;
  imageUrl?: string;
  updatedAt?: string;
}

/**
 * `GET /auctions/:code`: the list shape plus the documents and status.
 * @deprecated Use `AuctionRecord` (SPEC-005).
 */
export interface AuctionDetail extends Auction {
  matriculaUrl?: string;
  editalUrl?: string;
  description?: string;
  fulfilled?: boolean;
  available?: boolean;
  createdAt?: string;
}

// ---------------------------------------------------------------------------------------------
// SPEC-005 v2: the shape `GET /auctions` and `GET /auctions/:code` answer with
// (backend/src/auctions/dto/auction-response.dto.ts). Money and the discount are strings (AR-17).
//
// Three states, never collapsed (BR-004-15, BR-005-22): `null` = unknown (not collected yet),
// `[]` = collected and Caixa published none (show "Não informado"), a list = the values.
// ---------------------------------------------------------------------------------------------

export type Occupancy = 'OCCUPIED' | 'UNOCCUPIED';

export type PaymentMethod = 'OWN_RESOURCES' | 'FGTS' | 'FINANCING';

export type PhaseModality = 'SFI_AUCTION' | 'OPEN_BIDDING' | 'DIRECT_ONLINE_SALES' | 'ONLINE_SALES';

export interface AuctionPhaseRecord {
  modality: PhaseModality;
  /** Reais, e.g. "380000.00"; null when the phase has no minimum bid. */
  minimumPrice: string | null;
  /** ISO instants. */
  phaseDates?: string[];
  paymentMethods?: PaymentMethod[];
  expenseRules?: ExpenseRule[];
}

export interface AuctionRound {
  /** e.g. "1º Leilão". */
  label: string;
  /** Reais; null = unknown. */
  minimumPrice: string | null;
  /** An ISO instant when the round ends; null = open-ended (a direct online sale has no end). */
  date: string | null;
  /** The round running at the time of the request (the server's clock, not the browser's). */
  current: boolean;
  /** The round's date has passed at the time of the request; never for an open-ended one. */
  past: boolean;
}

export interface AuctionCurrentRound {
  label: string;
  /** null = open-ended. */
  date: string | null;
}

export interface AuctionDocuments {
  edital: { available: boolean; url: string | null; retrievedAt: string | null };
  /** The link is issued per request, to a signed-in account (`matricula-link`). */
  matricula: { available: boolean; retrievedAt: string | null };
}

export interface AuctionRecord {
  code: string;
  title: string | null;
  address: AuctionAddress | null;
  /** Reais; null when Caixa did not publish one. */
  appraisalPrice: string | null;
  phases: AuctionPhaseRecord[];
  currentPhase: AuctionPhaseRecord | null;
  /** null = not known yet. */
  propertyType: string | null;
  detailsUrl: string | null;
  imageUrl: string | null;
  photoUrls: string[];
  /** A matrícula link that is not a private copy (legacy). */
  matriculaUrl: string | null;
  hasMatricula: boolean;
  editalUrl: string | null;
  description: string | null;
  fulfilled: boolean;
  available: boolean;
  /** Available and not past its last sale round, by the server's clock. */
  active: boolean;
  /** Reais; null = unknown. */
  currentMinimumPrice: string | null;
  /** A percentage with two places ("25.00"); negative above the appraisal; null = unknown. */
  discountPercent: string | null;
  /** null = none known, never an empty list. */
  rounds: AuctionRound[] | null;
  currentRound: AuctionCurrentRound | null;
  /** null = unknown, never read as "no". */
  occupancy: Occupancy | null;
  /** null = unknown; [] = Caixa published none; else the values. */
  paymentMethods: PaymentMethod[] | null;
  /** null = unknown; [] = Caixa published none; else the rules. */
  expenseRules: ExpenseRule[] | null;
  /** null = never collected (or dropped for a new collection). */
  detailsCollectedAt: string | null;
  /** When a daily list last held the property; null = unknown. */
  lastSeenAt: string | null;
  documents: AuctionDocuments;
  updatedAt: string;
}

/** `GET /auctions/:code/matricula-link`. */
export interface MatriculaLink {
  url: string;
  expiresInSeconds: number;
}

// A Caixa property number: digits only (the importer reads it from the list or from `hdnimovel=\d+`
// of the details link; every real one has 10 to 14). The bound is looser than that on purpose and
// tight enough that the value cannot be `.`, `..`, a slash or an encoded dot.
const AUCTION_CODE = /^\d{6,20}$/;

/** SC-10: a route that puts the code into a backend path lets only this shape through. */
export function isAuctionCode(value: unknown): value is string {
  return typeof value === 'string' && AUCTION_CODE.test(value);
}
