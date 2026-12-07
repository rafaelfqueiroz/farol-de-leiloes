// AR-36: a favorite of the opt-in listing (BR-007-03) leaves the API through this class.
import { ApiProperty } from '@nestjs/swagger';
import { AuctionResponseDto } from '../../auctions/dto/auction-response.dto.js';
import type { FavoriteListing } from '../favorites.service.js';

export class FavoriteListingResponseDto {
  @ApiProperty({ type: String, description: 'Caixa code of the property' })
  code: string;

  @ApiProperty({ type: Boolean, description: 'The property is active now; false when it is gone' })
  active: boolean;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  addedAt: Date | null;

  @ApiProperty({
    type: () => AuctionResponseDto,
    nullable: true,
    description:
      'The property; null when the base has no property with that code (only older data: a favorite of an unknown code is refused, and a property is never deleted, BR-004-17)',
  })
  auction: AuctionResponseDto | null;

  constructor(listing: FavoriteListing) {
    this.code = listing.code;
    this.active = listing.active;
    this.addedAt = listing.addedAt;
    this.auction = listing.auction ? new AuctionResponseDto(listing.auction) : null;
  }
}
