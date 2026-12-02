// AR-34: the auction search, its options and the neighborhood queries as validated DTOs.
//
// Express 5 (Nest 12, #61) parses the query string with its `simple` parser (node:querystring): a
// repeated key becomes an array, bracket keys (`city[]`, `city[$ne]`) do not nest and stay their own
// unknown key, which `forbidNonWhitelisted` refuses (SC-10). The list filters take several values
// as a repeated key (`city=A&city=B`) or comma-separated (`city=A,B`); the transforms below
// normalise both to a list, and auctions.controller.spec.ts pins that contract.
//
// SPEC-005: every list is capped (MAX_LIST_VALUES) and every text bounded (MAX_TEXT_LENGTH); a
// request over a limit is refused with VALIDATION_FAILED, never silently cut (AR-34, AR-35).
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, type TransformFnParams } from 'class-transformer';
import { ArrayNotEmpty, IsEnum, IsIn, IsOptional, Matches } from 'class-validator';
import type { Decimal } from '../../common/money/money.js';
import { IsMoneyString, MONEY_API_PROPERTY } from '../../common/money/money-dto.js';
import { PaginationQueryDto } from '../../common/pagination/pagination-query.dto.js';
import { PaymentMethod } from '../domain/detail-data.js';
import { PhaseModality } from '../domain/modality.js';
import { AuctionSort, OCCUPANCY_FILTERS, UF_PATTERN } from '../domain/search.js';
import {
  apply,
  enumListRules,
  IsDiscountString,
  MAX_LIST_VALUES,
  NotAboveMaxPrice,
  textListRules,
} from './search-filter-rules.js';

/** The query string's lists: the shared rules behind the transform that makes a list of the key. */
const TextList = () => [Transform(toList), ...textListRules()];
const EnumList = (values: object) => [Transform(toList), ...enumListRules(values)];

const LIST_DESCRIPTION =
  'Several values: repeat the key (?k=A&k=B) or separate with commas (?k=A,B). ' +
  `At most ${MAX_LIST_VALUES}`;

/** A repeated key stays a list; `A, B` becomes ['A', 'B']; a single value stays a string. */
function splitCommas({ value }: TransformFnParams): unknown {
  // `city=A,B&city=C` arrives as ['A,B', 'C']: the commas of every element split.
  if (Array.isArray(value)) return value.flatMap((item) => splitOne(item));
  return typeof value === 'string' && value.includes(',') ? splitOne(value) : value;
}

function splitOne(item: unknown): unknown {
  return typeof item === 'string' && item.includes(',')
    ? item.split(',').map((part) => part.trim())
    : [item];
}

/** As splitCommas, but always a list: a single value becomes [value]. */
function toList(params: TransformFnParams): unknown {
  const value = splitCommas(params);
  return typeof value === 'string' ? [value] : value;
}

export class ListAuctionsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ type: String, description: 'UF, e.g. RN (case-insensitive)' })
  @IsOptional()
  @Matches(UF_PATTERN)
  state?: string;

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    description: `Cities, as stored (see /auctions/options/cities); any of them. ${LIST_DESCRIPTION}`,
  })
  @IsOptional()
  @apply(TextList())
  city?: string[];

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    description: `Neighborhoods, as stored (see /auctions/neighborhoods); any of them. ${LIST_DESCRIPTION}`,
  })
  @IsOptional()
  @apply(TextList())
  neighborhood?: string[];

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    description: `Property types, as stored (see /auctions/options/property-types); any of them; a property of unknown type never matches. ${LIST_DESCRIPTION}`,
  })
  @IsOptional()
  @apply(TextList())
  propertyType?: string[];

  @ApiPropertyOptional({
    enum: PhaseModality,
    isArray: true,
    description: `Modality of the sale; any of them. ${LIST_DESCRIPTION}`,
  })
  @IsOptional()
  @apply(EnumList(PhaseModality))
  modality?: PhaseModality[];

  @ApiPropertyOptional({
    enum: PaymentMethod,
    isArray: true,
    description: `Payment methods the property must accept: EVERY one listed; a property whose methods are unknown never matches. ${LIST_DESCRIPTION}`,
  })
  @IsOptional()
  @apply(EnumList(PaymentMethod))
  paymentMethods?: PaymentMethod[];

  @ApiPropertyOptional({
    enum: OCCUPANCY_FILTERS,
    description: 'Occupancy; a property of unknown occupancy is not excluded',
  })
  @IsOptional()
  @IsIn(OCCUPANCY_FILTERS)
  occupancy?: (typeof OCCUPANCY_FILTERS)[number];

  // AR-17: BRL bounds of the CURRENT minimum price (BR-005-10). A money string becomes a Decimal at the edge, never a float.
  @ApiPropertyOptional({ ...MONEY_API_PROPERTY, description: 'Lowest current minimum price, BRL' })
  @IsOptional()
  @IsMoneyString()
  @NotAboveMaxPrice()
  minPrice?: Decimal;

  @ApiPropertyOptional({ ...MONEY_API_PROPERTY, description: 'Highest current minimum price, BRL' })
  @IsOptional()
  @IsMoneyString()
  maxPrice?: Decimal;

  @ApiPropertyOptional({
    type: String,
    example: '40.00',
    description:
      'Lowest discount, a percentage 0 to 100 with at most 2 decimals, e.g. "40" or "39.90"',
  })
  @IsOptional()
  @IsDiscountString()
  minDiscount?: Decimal;

  @ApiPropertyOptional({
    enum: AuctionSort,
    default: AuctionSort.DATE_ASC,
    description: 'Order; unknown prices, discounts and dates go last in every order',
  })
  @IsOptional()
  @IsEnum(AuctionSort)
  sort: AuctionSort = AuctionSort.DATE_ASC;
}

export class NeighborhoodsQueryDto {
  @ApiProperty({ type: String, description: 'UF, e.g. RN (case-insensitive)' })
  @Matches(UF_PATTERN)
  state!: string;

  @ApiProperty({
    type: String,
    isArray: true,
    description: `Cities, as stored; any of them. ${LIST_DESCRIPTION}`,
  })
  @ArrayNotEmpty()
  @apply(TextList())
  city!: string[];
}

/** `GET /api/auctions/options/cities`: the state is required (BR-005-09). */
export class CitiesOptionsQueryDto {
  @ApiProperty({ type: String, description: 'UF, e.g. RN (case-insensitive)' })
  @Matches(UF_PATTERN)
  state!: string;
}

/** `GET /api/auctions/options/property-types`: narrowed by a state and cities when given. */
export class PropertyTypesOptionsQueryDto {
  @ApiPropertyOptional({ type: String, description: 'UF, e.g. RN (case-insensitive)' })
  @IsOptional()
  @Matches(UF_PATTERN)
  state?: string;

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    description: `Cities, as stored; any of them. ${LIST_DESCRIPTION}`,
  })
  @IsOptional()
  @apply(TextList())
  city?: string[];
}
