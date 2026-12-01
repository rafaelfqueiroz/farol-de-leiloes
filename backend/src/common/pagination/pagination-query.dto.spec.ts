// AR-35: the result window lives on the SHARED PaginationQueryDto, so every list endpoint that
// extends it gets the cap. These tests pin the DTO itself, not one endpoint.
import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { MAX_PAGE_SIZE, MAX_RESULT_WINDOW, PaginationQueryDto } from './pagination-query.dto.js';

async function fieldsRefused(query: Record<string, string>): Promise<string[]> {
  const errors = await validate(plainToInstance(PaginationQueryDto, query));
  return errors.map((error) => error.property).sort();
}

describe('PaginationQueryDto result window (AR-35)', () => {
  it.each([
    ['500', '100'],
    ['2500', '20'],
    ['50000', '1'],
    ['1', '100'],
  ])('accepts the last page of the window: page=%s pageSize=%s', async (page, pageSize) => {
    expect(await fieldsRefused({ page, pageSize })).toEqual([]);
  });

  it.each([
    ['501', '100'],
    ['2501', '20'],
    ['50001', '1'],
    ['1e18', '20'],
  ])('refuses page=%s with pageSize=%s on `page`, never clamping it', async (page, pageSize) => {
    expect(await fieldsRefused({ page, pageSize })).toEqual(['page']);
  });

  it('leaves an unreadable page or pageSize to its own validator', async () => {
    expect(await fieldsRefused({ page: 'x' })).toEqual(['page']);
    expect(await fieldsRefused({ page: '2', pageSize: '101' })).toEqual(['pageSize']);
    expect(await fieldsRefused({ page: '9999999', pageSize: 'ten' })).toEqual(['pageSize']);
  });

  it('keeps the window above the page size ceiling, so a first page is never refused', () => {
    expect(MAX_RESULT_WINDOW).toBeGreaterThanOrEqual(MAX_PAGE_SIZE);
  });
});
