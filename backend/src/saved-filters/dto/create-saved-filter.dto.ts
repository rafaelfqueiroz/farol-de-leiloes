import { applyDecorators } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsNotEmpty, IsObject, IsString, MaxLength, ValidateNested } from 'class-validator';
import { MAX_SAVED_FILTER_NAME_LENGTH } from '../domain/saved-filter-name.js';
import { FilterDataDto } from './filter-data.dto.js';

/**
 * BR-007-09: the name arrives trimmed and is validated trimmed, so "  " is empty and a name's
 * length is what it will be stored with. Unique per user, ignoring case and surrounding spaces.
 */
export function SavedFilterName(): PropertyDecorator {
  return applyDecorators(
    ApiProperty({
      type: String,
      minLength: 1,
      maxLength: MAX_SAVED_FILTER_NAME_LENGTH,
      description: 'Unique among the user filters, ignoring case and surrounding spaces',
    }),
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'string' ? value.trim() : value,
    ),
    IsString(),
    IsNotEmpty(),
    MaxLength(MAX_SAVED_FILTER_NAME_LENGTH),
  );
}

export class CreateSavedFilterDto {
  @SavedFilterName()
  name!: string;

  // ValidateNested alone lets a missing object through.
  @ApiProperty({ type: () => FilterDataDto })
  @IsObject()
  @ValidateNested()
  @Type(() => FilterDataDto)
  filters!: FilterDataDto;
}
