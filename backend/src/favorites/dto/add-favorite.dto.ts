import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

/** A Caixa property number is up to 40 letters, digits and dashes (auctions/domain/copy-keys.ts). */
export const MAX_AUCTION_CODE_LENGTH = 40;

export class AddFavoriteDto {
  @ApiProperty({
    type: String,
    maxLength: MAX_AUCTION_CODE_LENGTH,
    description: 'Caixa code of the property to favorite (it may be unavailable, BR-007-04)',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_AUCTION_CODE_LENGTH)
  code!: string;
}
