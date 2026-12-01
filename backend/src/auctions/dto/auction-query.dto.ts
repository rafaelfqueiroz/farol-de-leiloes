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
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  registerDecorator,
  type ValidationArguments,
} from 'class-validator';
import { Decimal } from '../../common/money/money.js';
import { IsMoneyString, MONEY_API_PROPERTY } from '../../common/money/money-dto.js';
import { PaginationQueryDto } from '../../common/pagination/pagination-query.dto.js';
import { PaymentMethod } from '../domain/detail-data.js';
import { PhaseModality } from '../domain/modality.js';
import { AuctionSort, OCCUPANCY_FILTERS, UF_PATTERN } from '../domain/search.js';
import { toCaixaText } from '../../common/text/caixa-text.js';

/** Most values one list filter takes (AR-34). */
export const MAX_LIST_VALUES = 30;
/** Longest text of a city, neighborhood or property type. */
export const MAX_TEXT_LENGTH = 100;

const LIST_DESCRIPTION =
  'Several values: repeat the key (?k=A&k=B) or separate with commas (?k=A,B). ' +
  `At most ${MAX_LIST_VALUES}`;

/** 0..100 with at most two places: the discount as the API shows it. */
const DISCOUNT_PATTERN = /^(100(\.0{1,2})?|\d{1,2}(\.\d{1,2})?)$/;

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

/**
 * Every text of the list must have something in Caixa's form: a blank text, or one made of accents
 * only, matches the properties stored with no value, and a person asking for it means nothing.
 */
function HasCaixaText(): PropertyDecorator {
  return (target: object, propertyKey: string | symbol) =>
    registerDecorator({
      name: 'hasCaixaText',
      target: target.constructor,
      propertyName: String(propertyKey),
      validator: {
        validate: (value: unknown) =>
          Array.isArray(value) &&
          value.every((item) => typeof item === 'string' && toCaixaText(item) !== ''),
        defaultMessage: () => '$property must not hold a blank text',
      },
    });
}

/** BR-005-10: the minimum price may not pass the maximum; reported on `minPrice`. */
function NotAboveMaxPrice(): PropertyDecorator {
  return (target: object, propertyKey: string | symbol) =>
    registerDecorator({
      name: 'notAboveMaxPrice',
      target: target.constructor,
      propertyName: String(propertyKey),
      validator: {
        validate: (value: unknown, args?: ValidationArguments) => {
          const max = (args?.object as { maxPrice?: unknown } | undefined)?.maxPrice;
          if (!(value instanceof Decimal) || !(max instanceof Decimal)) return true;
          return value.lte(max);
        },
        defaultMessage: () => '$property must not be above maxPrice',
      },
    });
}

/** The list of texts every multi-value filter shares: capped, each text non-empty and bounded. */
const TextList = () => [
  Transform(toList),
  IsArray(),
  ArrayMaxSize(MAX_LIST_VALUES),
  IsString({ each: true }),
  IsNotEmpty({ each: true }),
  HasCaixaText(),
  MaxLength(MAX_TEXT_LENGTH, { each: true }),
];

/** A list of members of an enum: capped, every value one of the enum's. */
const EnumList = (values: object) => [
  Transform(toList),
  IsArray(),
  ArrayMaxSize(MAX_LIST_VALUES),
  IsEnum(values, { each: true }),
];

function apply(decorators: PropertyDecorator[]): PropertyDecorator {
  return (target, key) => decorators.forEach((decorator) => decorator(target, key));
}

/**
 * BR-005-10: a minimum discount as a decimal string, 0 to 100 with at most two places. It becomes
 * a Decimal at the edge, never a float; a number, an array or an object is refused.
 */
function IsDiscountString(): PropertyDecorator {
  return (target: object, propertyKey: string | symbol) => {
    Transform(({ value }: TransformFnParams) =>
      typeof value === 'string' && DISCOUNT_PATTERN.test(value) ? new Decimal(value) : value,
    )(target, propertyKey);
    registerDecorator({
      name: 'isDiscountString',
      target: target.constructor,
      propertyName: String(propertyKey),
      validator: {
        // `instanceof`: only the transform above makes a Decimal, and only from the pattern.
        validate: (value: unknown) => value instanceof Decimal,
        defaultMessage: () =>
          '$property must be a percentage from 0 to 100 with at most 2 decimals',
      },
    });
  };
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
