// AR-35: every list endpoint takes `page` and `pageSize` (max 100). A pageSize outside 1..100 is
// refused as VALIDATION_FAILED, never clamped: a client asking for 500 rows should learn it gets
// at most 100 instead of silently paging wrong.
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  Max,
  Min,
  registerDecorator,
  type ValidationArguments,
} from 'class-validator';

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

/**
 * SC-33: the deepest result a search may reach, `page x pageSize`, refused (never clamped) beyond
 * it. A public, unauthenticated search sorts on fields computed at read time, so no index serves
 * the order and a deep page costs a sort of everything before it. The cap must stay ABOVE the
 * active catalogue (tens of thousands of properties, ARCHITECTURE: the reference workload is
 * 50 000), so that paging through the whole result set still reaches every property exactly once
 * (SPEC-005 BR-005-15). Raise it together with the catalogue, never above what one query can sort.
 */
export const MAX_RESULT_WINDOW = 50_000;

/**
 * SC-33: `page x pageSize` may not pass MAX_RESULT_WINDOW. Reported on `page`, the field the caller
 * moves; an unreadable page or pageSize is left to their own validators.
 */
function MaxResultWindow(): PropertyDecorator {
  return (target, propertyKey) =>
    registerDecorator({
      name: 'maxResultWindow',
      target: target.constructor,
      propertyName: String(propertyKey),
      validator: {
        validate: (value: unknown, args?: ValidationArguments) => {
          const pageSize = (args?.object as { pageSize?: unknown } | undefined)?.pageSize;
          if (!Number.isFinite(value) || !Number.isFinite(pageSize)) return true;
          return (value as number) * (pageSize as number) <= MAX_RESULT_WINDOW;
        },
        defaultMessage: () => `$property x pageSize must not pass ${MAX_RESULT_WINDOW} results`,
      },
    });
}

export class PaginationQueryDto {
  @ApiPropertyOptional({ type: 'integer', minimum: 1, default: 1, description: '1-based page' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @MaxResultWindow()
  page: number = 1;

  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    maximum: MAX_PAGE_SIZE,
    default: DEFAULT_PAGE_SIZE,
    description: `Items per page, 1 to ${MAX_PAGE_SIZE}`,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_SIZE)
  pageSize: number = DEFAULT_PAGE_SIZE;
}
