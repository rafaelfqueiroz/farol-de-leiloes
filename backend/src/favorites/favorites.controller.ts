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
  ApiExtraModels,
  getSchemaPath,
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
import { ApiJwtAuth } from '../auth/decorators/api-jwt-auth.decorator.js';
import { ApiConfirmedEmail } from '../auth/decorators/api-confirmed-email.decorator.js';
import { ConfirmedEmailGuard } from '../auth/guards/confirmed-email.guard.js';
import { AuctionResponseDto } from '../auctions/dto/auction-response.dto.js';
import { ApiErrorResponses } from '../common/errors/api-error-responses.decorator.js';
import { ErrorResponseDto } from '../common/errors/error-response.dto.js';
import {
  ApiPaginatedResponse,
  PaginatedResponseDto,
} from '../common/pagination/api-paginated-response.decorator.js';
import { mapPage, type Paginated } from '../common/pagination/paginated.js';

@ApiTags('favorites')
@ApiErrorResponses()
@ApiJwtAuth()
@ApiConfirmedEmail()
@UseGuards(ConfirmedEmailGuard) // BR-001-04: server-side, not only the frontend banner
@Controller('favorites')
export class FavoritesController {
  constructor(private readonly favoritesService: FavoritesService) {}

  // AR-28 expand: without the flag the answer is today's (active properties only, as auctions);
  // with it, every favorite with its `active` flag. A later contract step flips the default.
  @Get()
  @ApiOperation({
    summary: 'The signed-in user favorites (paginated, AR-35)',
    description:
      'Default: the favorited properties that are active, as auctions. With ' +
      'includeUnavailable=true: every favorite, as { code, active, addedAt, auction } (BR-007-03); ' +
      'the active properties first, then the withdrawn, inactive or deleted ones, each group most ' +
      'recently added first, ordered over the whole list before it is paged (BR-007-05); auction ' +
      'is null for a property that no longer exists.',
  })
  @ApiPaginatedResponse(AuctionResponseDto)
  @ApiExtraModels(FavoriteListingResponseDto)
  @ApiOkResponse({
    description:
      'A page of AuctionResponseDto, or of FavoriteListingResponseDto with includeUnavailable=true',
    schema: {
      allOf: [
        { $ref: getSchemaPath(PaginatedResponseDto) },
        {
          type: 'object',
          required: ['items'],
          properties: {
            items: {
              type: 'array',
              items: {
                oneOf: [
                  { $ref: getSchemaPath(AuctionResponseDto) },
                  { $ref: getSchemaPath(FavoriteListingResponseDto) },
                ],
              },
            },
          },
        },
      ],
    },
  })
  async findAll(
    @Access() access: AccessContext,
    @Query() query: ListFavoritesQueryDto,
  ): Promise<Paginated<AuctionResponseDto | FavoriteListingResponseDto>> {
    const { includeUnavailable, ...pageRequest } = query;
    if (includeUnavailable) {
      const page = await this.favoritesService.findPageIncludingUnavailable(access, pageRequest);
      return mapPage(page, (listing) => new FavoriteListingResponseDto(listing));
    }
    const page = await this.favoritesService.findPage(access, pageRequest);
    return mapPage(page, (auction) => new AuctionResponseDto(auction));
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
