// The search criteria a saved filter stores: EVERY filter GET /api/auctions takes (SPEC-005) and its
// sort (owner decision on #5), with the list filters always as lists. The rules are the search's own
// (auctions/dto/search-filter-rules.ts and the shared constants), so a saved filter holds nothing the
// search would refuse. FilterDataDto is the request (AR-34); FilterDataResponseDto the response,
// each field copied explicitly (AR-36). Money is a string over JSON both ways (AR-17).
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsIn, IsOptional, Matches } from 'class-validator';
import { PaymentMethod } from '../../auctions/domain/detail-data.js';
import { PhaseModality } from '../../auctions/domain/modality.js';
import { AuctionSort, OCCUPANCY_FILTERS, UF_PATTERN } from '../../auctions/domain/search.js';
import {
  apply,
  enumListRules,
  IsDiscountString,
  MAX_LIST_VALUES,
  NoComma,
  NotAboveMaxPrice,
  textListRules,
} from '../../auctions/dto/search-filter-rules.js';
import type { Decimal } from '../../common/money/money.js';
import { IsMoneyString, MONEY_API_PROPERTY, moneyToJson } from '../../common/money/money-dto.js';
import { FilterData } from '../interfaces/saved-filter.interface.js';

const LIST = `At most ${MAX_LIST_VALUES} values`;

export class FilterDataDto {
  @ApiPropertyOptional({ type: String, description: 'UF, e.g. SP (any case)' })
  @IsOptional()
  @Matches(UF_PATTERN)
  state?: string;

  @ApiPropertyOptional({ type: String, isArray: true, description: `Cities, as stored. ${LIST}` })
  @IsOptional()
  @apply(textListRules())
  @NoComma()
  city?: string[];

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    description: `Neighborhoods, as stored. ${LIST}`,
  })
  @IsOptional()
  @apply(textListRules())
  @NoComma()
  neighborhood?: string[];

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    description: `Property types, as stored. ${LIST}`,
  })
  @IsOptional()
  @apply(textListRules())
  @NoComma()
  propertyType?: string[];

  @ApiPropertyOptional({ enum: PhaseModality, isArray: true, description: `Modalities. ${LIST}` })
  @IsOptional()
  @apply(enumListRules(PhaseModality))
  modality?: PhaseModality[];

  @ApiPropertyOptional({
    enum: PaymentMethod,
    isArray: true,
    description: `Payment methods the property must accept (every one). ${LIST}`,
  })
  @IsOptional()
  @apply(enumListRules(PaymentMethod))
  paymentMethods?: PaymentMethod[];

  @ApiPropertyOptional({ enum: OCCUPANCY_FILTERS, description: 'Occupancy' })
  @IsOptional()
  @IsIn(OCCUPANCY_FILTERS)
  occupancy?: (typeof OCCUPANCY_FILTERS)[number];

  // Prices in reais, despite the name: the bounds of GET /api/auctions' minPrice/maxPrice.
  @ApiPropertyOptional({ ...MONEY_API_PROPERTY, description: 'Lowest minimum price, BRL' })
  @IsOptional()
  @IsMoneyString()
  @NotAboveMaxPrice()
  minPrice?: Decimal;

  @ApiPropertyOptional({ ...MONEY_API_PROPERTY, description: 'Highest minimum price, BRL' })
  @IsOptional()
  @IsMoneyString()
  maxPrice?: Decimal;

  @ApiPropertyOptional({
    type: String,
    example: '40.00',
    description: 'Lowest discount, a percentage 0 to 100 with at most 2 decimals',
  })
  @IsOptional()
  @IsDiscountString()
  minDiscount?: Decimal;

  // No default here (the search's is DATE_ASC): a filter saved without a sort keeps none.
  @ApiPropertyOptional({ enum: AuctionSort, description: 'Order of the results' })
  @IsOptional()
  @IsEnum(AuctionSort)
  sort?: AuctionSort;

  /**
   * Only the criteria that were given: the driver would store an undefined one as null, and
   * @IsOptional lets an explicit null through, which means the same as absent.
   */
  toFilterData(): FilterData {
    const data: FilterData = {
      state: this.state,
      city: this.city,
      neighborhood: this.neighborhood,
      propertyType: this.propertyType,
      modality: this.modality,
      paymentMethods: this.paymentMethods,
      occupancy: this.occupancy,
      minPrice: this.minPrice,
      maxPrice: this.maxPrice,
      minDiscount: this.minDiscount,
      sort: this.sort,
    };
    return Object.fromEntries(
      Object.entries(data).filter(([, value]) => value !== undefined && value !== null),
    ) as FilterData;
  }
}

export class FilterDataResponseDto {
  @ApiPropertyOptional({ type: String, description: 'UF, e.g. SP' })
  state?: string;

  @ApiPropertyOptional({ type: String, isArray: true })
  city?: string[];

  @ApiPropertyOptional({ type: String, isArray: true })
  neighborhood?: string[];

  @ApiPropertyOptional({ type: String, isArray: true })
  propertyType?: string[];

  @ApiPropertyOptional({ type: String, isArray: true, description: 'As saved' })
  modality?: string[];

  @ApiPropertyOptional({ type: String, isArray: true, description: 'As saved' })
  paymentMethods?: string[];

  @ApiPropertyOptional({ type: String, description: 'As saved' })
  occupancy?: string;

  @ApiPropertyOptional({ ...MONEY_API_PROPERTY, description: 'Lowest minimum price, BRL' })
  minPrice?: string;

  @ApiPropertyOptional({ ...MONEY_API_PROPERTY, description: 'Highest minimum price, BRL' })
  maxPrice?: string;

  @ApiPropertyOptional({ type: String, example: '40.00', description: 'Lowest discount, percent' })
  minDiscount?: string;

  @ApiPropertyOptional({ type: String, description: 'As saved' })
  sort?: string;

  constructor(filters: FilterData) {
    this.state = filters.state;
    this.city = filters.city;
    this.neighborhood = filters.neighborhood;
    this.propertyType = filters.propertyType;
    this.modality = filters.modality;
    this.paymentMethods = filters.paymentMethods;
    this.occupancy = filters.occupancy;
    this.minPrice = moneyToJson(filters.minPrice);
    this.maxPrice = moneyToJson(filters.maxPrice);
    // A percentage with two places, as the search takes it (a Decimal, not money).
    this.minDiscount = filters.minDiscount?.toFixed(2);
    this.sort = filters.sort;
  }
}
