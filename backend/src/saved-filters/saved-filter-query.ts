// The only way from a saved filter to a search query (AR-33, SPEC-008 alerts). A read keeps every
// stored text as saved (BR-007-10), so the criteria may lie outside what the search accepts; they
// are run through ListAuctionsQueryDto with the global ValidationPipe's own options (app.setup.ts)
// before they are used, and a refusal is the same VALIDATION_FAILED naming the fields (SC-10, AR-40).
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DomainError } from '../common/errors/domain-error.js';
import { propertyPaths } from '../app.setup.js';
import { ListAuctionsQueryDto } from '../auctions/dto/auction-query.dto.js';
import type { QueryFilters } from '../auctions/auctions.service.js';
import { moneyToJson } from '../common/money/money-dto.js';
import type { FilterData } from './interfaces/saved-filter.interface.js';

/** The list filters, which the query DTO splits on commas: a saved text with one is not valid. */
const TEXT_LISTS = ['city', 'neighborhood', 'propertyType'] as const;

export async function toSearchQuery(filters: FilterData): Promise<ListAuctionsQueryDto> {
  const { minPrice, maxPrice, minDiscount, ...rest } = filters;
  // The shape the query string parses to: lists as arrays, money and discount as strings.
  const input: Record<string, unknown> = {
    ...rest,
    ...(minPrice && { minPrice: moneyToJson(minPrice) }),
    ...(maxPrice && { maxPrice: moneyToJson(maxPrice) }),
    ...(minDiscount && { minDiscount: minDiscount.toFixed(2) }),
  };
  const query = plainToInstance(ListAuctionsQueryDto, input);
  const errors = await validate(query, { whitelist: true, forbidNonWhitelisted: true });
  const commaFields = TEXT_LISTS.filter((field) => filters[field]?.some((v) => v.includes(',')));
  const fields = [...new Set([...propertyPaths(errors), ...commaFields])];
  if (fields.length > 0) throw new DomainError('VALIDATION_FAILED', { fields });
  return query;
}

/**
 * The saved criteria as the search matches them: `toSearchQuery` without the search's paging, for
 * the reads that take every match (the alert baseline and the daily digest, SPEC-008 BR-008-15).
 */
export async function toMatchingCriteria(filters: FilterData): Promise<QueryFilters> {
  const query = await toSearchQuery(filters);
  return Object.fromEntries(
    Object.entries(query).filter(([name]) => name !== 'page' && name !== 'pageSize'),
  ) as QueryFilters;
}
