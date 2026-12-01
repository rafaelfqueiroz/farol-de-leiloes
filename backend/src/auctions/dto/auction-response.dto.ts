// AR-36: an auction leaves the API through these classes only, each field copied explicitly, so
// a field added to the stored document (storage keys, availability bookkeeping) never leaks.
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Auction, Phase } from '../interfaces/auction.interface.js';
import {
  Address,
  ExpenseRule,
  Occupancy,
  PaymentMethod,
  PhaseModality,
} from '../schemas/auction.schema.js';
import { MONEY_API_PROPERTY, moneyToJson } from '../../common/money/money-dto.js';
import { roundPrice, type Round } from '../domain/rounds.js';

export class AuctionAddressDto {
  @ApiPropertyOptional({ type: String })
  street?: string;

  @ApiPropertyOptional({ type: String })
  neighborhood?: string;

  @ApiPropertyOptional({ type: String })
  city?: string;

  @ApiPropertyOptional({ type: String, description: 'UF, e.g. SP' })
  state?: string;

  @ApiPropertyOptional({ type: String })
  zipcode?: string;

  constructor(address: Address) {
    this.street = address.street;
    this.neighborhood = address.neighborhood;
    this.city = address.city;
    this.state = address.state;
    this.zipcode = address.zipcode;
  }
}

export class ExpenseRuleDto {
  @ApiProperty({ type: String, description: 'e.g. Condomínio, Tributos' })
  type: string;

  @ApiProperty({ type: String })
  description: string;

  constructor(rule: ExpenseRule) {
    this.type = rule.type;
    this.description = rule.description;
  }
}

export class AuctionPhaseDto {
  @ApiProperty({ enum: PhaseModality, enumName: 'PhaseModality' })
  modality: PhaseModality;

  // AR-17: money leaves the API as a string of reais.
  @ApiProperty({ ...MONEY_API_PROPERTY, nullable: true, description: 'Minimum price in BRL' })
  minimumPrice: string | null;

  @ApiPropertyOptional({ type: String, format: 'date-time', isArray: true })
  phaseDates?: Date[];

  @ApiPropertyOptional({ enum: PaymentMethod, enumName: 'PaymentMethod', isArray: true })
  paymentMethods?: PaymentMethod[];

  @ApiPropertyOptional({ type: () => ExpenseRuleDto, isArray: true })
  expenseRules?: ExpenseRuleDto[];

  constructor(phase: Phase) {
    this.modality = phase.modality;
    this.minimumPrice = moneyToJson(phase.minimumPrice);
    this.phaseDates = phase.phaseDates;
    this.paymentMethods = phase.paymentMethods;
    this.expenseRules = phase.expenseRules?.map((rule) => new ExpenseRuleDto(rule));
  }
}

export class AuctionRoundDto {
  @ApiProperty({ type: String, example: '1º Leilão' })
  label: string;

  @ApiProperty({
    ...MONEY_API_PROPERTY,
    nullable: true,
    description: 'Minimum price of the round in BRL (the list’s later figure wins); null = unknown',
  })
  minimumPrice: string | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'When the round ends; null = open-ended (a direct online sale has no end date)',
  })
  date: Date | null;

  @ApiProperty({ type: Boolean, description: 'The round running at the time of the request' })
  current: boolean;

  @ApiProperty({
    type: Boolean,
    description:
      'The round’s date has passed at the time of the request; never for an open-ended one',
  })
  past: boolean;

  constructor(standing: Auction['roundStandings'][number]) {
    this.label = standing.round.label;
    this.minimumPrice = moneyToJson(roundPrice(standing.round));
    this.date = standing.round.date;
    this.current = standing.current;
    this.past = standing.past;
  }
}

export class AuctionCurrentRoundDto {
  @ApiProperty({ type: String })
  label: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'null = open-ended',
  })
  date: Date | null;

  constructor(round: Round) {
    this.label = round.label;
    this.date = round.date;
  }
}

export class AuctionEditalDto {
  @ApiProperty({ type: Boolean, description: 'The platform keeps a copy of the current edital' })
  available: boolean;

  @ApiProperty({ type: String, nullable: true, description: 'Public link to the platform’s copy' })
  url: string | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'When the platform retrieved the current copy; null = none kept',
  })
  retrievedAt: Date | null;

  constructor(edital: Auction['documents']['edital']) {
    this.available = edital.available;
    this.url = edital.url;
    this.retrievedAt = edital.retrievedAt;
  }
}

export class AuctionMatriculaDto {
  @ApiProperty({
    type: Boolean,
    description:
      'A matrícula is available: the platform’s private copy (its download link is issued per request, for platform admins only) or, for a legacy record, Caixa’s own link',
  })
  available: boolean;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'When the platform retrieved the current copy; null = none kept',
  })
  retrievedAt: Date | null;

  constructor(matricula: Auction['documents']['matricula']) {
    this.available = matricula.available;
    this.retrievedAt = matricula.retrievedAt;
  }
}

export class AuctionDocumentsDto {
  @ApiProperty({ type: () => AuctionEditalDto })
  edital: AuctionEditalDto;

  @ApiProperty({ type: () => AuctionMatriculaDto })
  matricula: AuctionMatriculaDto;

  constructor(documents: Auction['documents']) {
    this.edital = new AuctionEditalDto(documents.edital);
    this.matricula = new AuctionMatriculaDto(documents.matricula);
  }
}

export class AuctionResponseDto {
  @ApiProperty({ type: String, description: 'Caixa property number' })
  code: string;

  @ApiProperty({ type: String, nullable: true })
  title: string | null;

  @ApiProperty({ type: () => AuctionAddressDto, nullable: true })
  address: AuctionAddressDto | null;

  @ApiProperty({ ...MONEY_API_PROPERTY, nullable: true, description: 'Appraisal in BRL' })
  appraisalPrice: string | null;

  @ApiProperty({ type: () => AuctionPhaseDto, isArray: true })
  phases: AuctionPhaseDto[];

  @ApiProperty({ type: () => AuctionPhaseDto, nullable: true })
  currentPhase: AuctionPhaseDto | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Property type (e.g. Casa); null = not known yet',
  })
  propertyType: string | null;

  @ApiProperty({ type: String, nullable: true })
  detailsUrl: string | null;

  @ApiProperty({ type: String, nullable: true })
  imageUrl: string | null;

  @ApiProperty({
    type: [String],
    description: 'The platform’s own copies of the gallery photos (kept after Caixa removes them)',
  })
  photoUrls: string[];

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'A matrícula link that is not a private copy (legacy); null for a private copy',
  })
  matriculaUrl: string | null;

  @ApiProperty({
    type: Boolean,
    description:
      'The platform keeps a copy of the matrícula; its download link is issued per request (60 s)',
  })
  hasMatricula: boolean;

  @ApiProperty({ type: String, nullable: true })
  editalUrl: string | null;

  @ApiProperty({ type: String, nullable: true })
  description: string | null;

  @ApiProperty({ type: Boolean, description: 'Details page already scraped' })
  fulfilled: boolean;

  @ApiProperty({ type: Boolean, description: 'On the last applied list of the daily import' })
  available: boolean;

  @ApiProperty({
    type: Boolean,
    description: 'Available and not past its last sale round, at the time of the request',
  })
  active: boolean;

  @ApiProperty({
    ...MONEY_API_PROPERTY,
    nullable: true,
    description: 'Minimum price of the current sale round in BRL; null when unknown',
  })
  currentMinimumPrice: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '25.00',
    description:
      'Discount over the appraisal as a percentage, computed at the time of the request; negative when the price is above the appraisal; null when unknown',
  })
  discountPercent: string | null;

  @ApiProperty({
    type: () => AuctionRoundDto,
    isArray: true,
    nullable: true,
    description:
      'Every sale round, in stored order; null = none known (rounds not collected yet, or a page that dated none): never an empty list. paymentMethods and expenseRules share one convention (BR-005-22): null = unknown (details not collected yet); [] = collected and Caixa published none (show "Não informado"); else the values. occupancy is the value or null = unknown. `detailsCollectedAt` null means the details were never collected (or were dropped for a new collection).',
  })
  rounds: AuctionRoundDto[] | null;

  @ApiProperty({
    type: () => AuctionCurrentRoundDto,
    nullable: true,
    description: 'The round running at the time of the request; null = unknown or none left',
  })
  currentRound: AuctionCurrentRoundDto | null;

  @ApiProperty({
    enum: ['OCCUPIED', 'UNOCCUPIED'],
    enumName: 'Occupancy',
    nullable: true,
    description: 'null = unknown (not collected, or the page does not say); never read as "no"',
  })
  occupancy: Occupancy | null;

  @ApiProperty({
    enum: PaymentMethod,
    enumName: 'PaymentMethod',
    isArray: true,
    nullable: true,
    description: 'Accepted payment methods; null = unknown; [] = collected, Caixa published none',
  })
  paymentMethods: PaymentMethod[] | null;

  @ApiProperty({
    type: () => ExpenseRuleDto,
    isArray: true,
    nullable: true,
    description:
      'Expense rules as Caixa published them; null = unknown; [] = collected, Caixa published none',
  })
  expenseRules: ExpenseRuleDto[] | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'When the details page was last collected; null = not collected yet',
  })
  detailsCollectedAt: Date | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'When a daily list last contained the property: the date of its last known data; null = unknown',
  })
  lastSeenAt: Date | null;

  @ApiProperty({
    type: () => AuctionDocumentsDto,
    description: 'The platform’s stored copies of the edital and the matrícula (BR-005-21)',
  })
  documents: AuctionDocumentsDto;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: Date;

  constructor(auction: Auction) {
    this.code = auction.code;
    this.title = auction.title;
    this.address = auction.address ? new AuctionAddressDto(auction.address) : null;
    this.appraisalPrice = moneyToJson(auction.appraisalPrice);
    this.phases = auction.phases.map((phase) => new AuctionPhaseDto(phase));
    this.currentPhase = auction.currentPhase ? new AuctionPhaseDto(auction.currentPhase) : null;
    this.propertyType = auction.propertyType;
    this.detailsUrl = auction.detailsUrl;
    this.imageUrl = auction.imageUrl;
    this.photoUrls = auction.photoUrls;
    this.matriculaUrl = auction.matriculaUrl;
    this.hasMatricula = auction.hasMatricula;
    this.editalUrl = auction.editalUrl;
    this.description = auction.description;
    this.fulfilled = auction.fulfilled;
    this.available = auction.available;
    this.active = auction.active;
    this.currentMinimumPrice = moneyToJson(auction.currentMinimumPrice);
    this.discountPercent = moneyToJson(auction.discountPercent); // two places, half-even (AR-19)
    this.rounds =
      auction.roundStandings.length > 0
        ? auction.roundStandings.map((standing) => new AuctionRoundDto(standing))
        : null; // BR-004-15: no rounds is unknown, never an empty list of sales
    this.currentRound = auction.currentRound
      ? new AuctionCurrentRoundDto(auction.currentRound)
      : null;
    this.occupancy = auction.occupancy;
    this.paymentMethods = auction.paymentMethods;
    this.expenseRules = auction.expenseRules?.map((rule) => new ExpenseRuleDto(rule)) ?? null;
    this.detailsCollectedAt = auction.detailsCollectedAt;
    this.lastSeenAt = auction.listSeenAt;
    this.documents = new AuctionDocumentsDto(auction.documents);
    this.updatedAt = auction.updatedAt;
  }
}
