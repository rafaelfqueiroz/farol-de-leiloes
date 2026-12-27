import {
  Controller,
  UseGuards,
  Get,
  Post,
  Delete,
  Body,
  Param,
  Query,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { FavoritesService } from './favorites.service.js';
import { AddFavoriteDto } from './dto/add-favorite.dto.js';
import { ListFavoritesQueryDto } from './dto/list-favorites-query.dto.js';
import { FavoriteListingResponseDto } from './dto/favorite-listing-response.dto.js';
import { FavoriteCodesResponseDto } from './dto/favorite-codes-response.dto.js';
import type { AccessContext } from '../access/access-context.js';
import { Access } from '../access/decorators/access.decorator.js';
import { ApiJwtAuth } from '../auth/contracts/api-jwt-auth.decorator.js';
import { ApiConfirmedEmail } from '../auth/contracts/api-confirmed-email.decorator.js';
import { ConfirmedEmailGuard } from '../auth/contracts/confirmed-email.guard.js';
import { AuctionResponseDto } from '../auctions/dto/auction-response.dto.js';
import { ApiErrorResponses } from '../common/errors/api-error-responses.decorator.js';
import { ErrorResponseDto } from '../common/errors/error-response.dto.js';
import { ApiPaginatedResponse } from '../common/pagination/api-paginated-response.decorator.js';
import { mapPage, type Paginated } from '../common/pagination/paginated.js';

@ApiTags('favorites')
@ApiErrorResponses()
@ApiJwtAuth()
@ApiConfirmedEmail()
@UseGuards(ConfirmedEmailGuard) // BR-001-04: server-side, not only the frontend banner
@Controller('favorites')
export class FavoritesController {
  constructor(private readonly favoritesService: FavoritesService) {}

  @Get()
  @ApiOperation({
    summary: 'The signed-in user favorites (paginated, AR-35)',
    description:
      'BR-007-03, BR-007-05: every favorite, as { code, active, addedAt, auction }: the active ' +
      'properties first, then the withdrawn, inactive or deleted ones, each group most recently ' +
      'added first, ordered over the whole list before it is paged; auction is null for a ' +
      'property that no longer exists. includeUnavailable is deprecated and ignored (AR-28).',
  })
  @ApiPaginatedResponse(FavoriteListingResponseDto)
  async findAll(
    @Access() access: AccessContext,
    @Query() query: ListFavoritesQueryDto,
  ): Promise<Paginated<FavoriteListingResponseDto>> {
    // AR-28 contract: the deprecated flag changes nothing; only the page reaches the service.
    const page = await this.favoritesService.findPage(access, {
      page: query.page,
      pageSize: query.pageSize,
    });
    return mapPage(page, (listing) => new FavoriteListingResponseDto(listing));
  }

  // BR-001-04: like the rest of this controller, 403 EMAIL_VERIFICATION_REQUIRED while the email is
  // unconfirmed; the frontend answers with the global confirm-your-email banner.
  @Get('codes')
  @ApiOperation({ summary: 'Codes of every auction the signed-in user favorited' })
  @ApiOkResponse({ type: FavoriteCodesResponseDto })
  async findCodes(@Access() access: AccessContext): Promise<FavoriteCodesResponseDto> {
    return new FavoriteCodesResponseDto(await this.favoritesService.findCodes(access));
  }

  @Post()
  @ApiOperation({
    summary: 'Favorite a property (idempotent, race-safe)',
    description:
      'The property may be unavailable or inactive (BR-007-04). Favoriting it again, or twice at ' +
      'once, answers the same property with one favorite stored. An unknown code is ' +
      'AUCTION_NOT_FOUND and nothing is written.',
  })
  @ApiCreatedResponse({ type: AuctionResponseDto })
  @ApiNotFoundResponse({ description: 'AUCTION_NOT_FOUND', type: ErrorResponseDto })
  async create(
    @Access() access: AccessContext,
    @Body() dto: AddFavoriteDto,
  ): Promise<AuctionResponseDto> {
    const auction = await this.favoritesService.create(access, dto.code);
    return new AuctionResponseDto(auction);
  }

  @Delete(':code')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove an auction from the favorites (idempotent)' })
  @ApiNoContentResponse({ description: 'Removed, or was not a favorite' })
  async remove(@Access() access: AccessContext, @Param('code') code: string): Promise<void> {
    await this.favoritesService.remove(access, code);
  }
}
