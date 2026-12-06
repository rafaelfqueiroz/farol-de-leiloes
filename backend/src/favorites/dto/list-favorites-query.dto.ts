import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';
import { PaginationQueryDto } from '../../common/pagination/pagination-query.dto.js';

export class ListFavoritesQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    type: Boolean,
    default: false,
    description:
      'AR-28 (expand): true answers EVERY favorite, active or not, as { code, active, addedAt, ' +
      'auction } (auction is null when the property was deleted): the active properties first, ' +
      'then the others, each group most recently added first, ordered before paging (BR-007-05). ' +
      'The default (false) keeps the ' +
      'current answer: the favorited properties that are active, as auctions.',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  includeUnavailable?: boolean;
}
