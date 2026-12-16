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

/**
 * What a phase still tells: its modality. Its price, dates, payment methods and expense rules are
 * the list's own figures, which the round and detail fields (`rounds`, `currentMinimumPrice`,
 * `paymentMethods`, `expenseRules`) replace; nothing reads them from here (#197).
 */
export interface AuctionPhaseRecord {
  modality: PhaseModality;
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
  /**
   * `available`: a private copy; its link is issued per request, to a signed-in account
   * (`matricula-link`). `withheld`: a legacy copy exists but the API does not link it (SC-18). The API never
   * sends a matrícula URL.
   */
  matricula: { available: boolean; withheld: boolean; retrievedAt: string | null };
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

// The backend's cap on a code (add-favorite.dto.ts, MAX_AUCTION_CODE_LENGTH).
const MAX_STORED_CODE_LENGTH = 40;

/**
 * SC-10: a code as a stored record may hold it. Looser than `isAuctionCode` on purpose: the importer
 * keeps what the list's number column holds, and a favorite of any such property must stay
 * removable. All it asks is one ordinary path segment within the backend's length.
 */
export function isStoredCodeSegment(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_STORED_CODE_LENGTH &&
    value !== '.' &&
    value !== '..' &&
    !/[/\\]/.test(value)
  );
}
