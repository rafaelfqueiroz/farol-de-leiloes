import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';
import { PaginationQueryDto } from '../../common/pagination/pagination-query.dto.js';

export class ListFavoritesQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    type: Boolean,
    deprecated: true,
    description:
      'DEPRECATED, ignored (AR-28 contract): the list always answers every favorite, as ' +
      '{ code, active, addedAt, auction }. Still accepted (true or false) so a client that sends ' +
      'it gets no 400; any other value is refused.',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  includeUnavailable?: boolean;
}
