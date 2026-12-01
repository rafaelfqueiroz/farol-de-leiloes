import { Public } from '../auth/decorators/public.decorator.js';
import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { SkipThrottle, Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuctionsService } from './auctions.service.js';
import { SEARCH_RATE_LIMIT } from './search-rate-limit.js';
import { LastUpdateResponseDto } from './import-runs/import-run-response.dto.js';
import { ImportRunService } from './import-runs/import-run.service.js';
import { AuctionResponseDto } from './dto/auction-response.dto.js';
import {
  CitiesOptionsQueryDto,
  ListAuctionsQueryDto,
  NeighborhoodsQueryDto,
  PropertyTypesOptionsQueryDto,
} from './dto/auction-query.dto.js';
import {
  CitiesResponseDto,
  NeighborhoodsResponseDto,
  PropertyTypesResponseDto,
  SitemapCodesResponseDto,
} from './dto/auction-lookup-response.dto.js';
import { DomainError } from '../common/errors/domain-error.js';
import { ApiErrorResponses } from '../common/errors/api-error-responses.decorator.js';
import { ErrorResponseDto } from '../common/errors/error-response.dto.js';
import { ApiPaginatedResponse } from '../common/pagination/api-paginated-response.decorator.js';
import { mapPage, type Paginated } from '../common/pagination/paginated.js';

@ApiTags('auctions')
@ApiErrorResponses()
@Public()
@Controller('auctions')
export class AuctionsController {
  constructor(
    private readonly auctions: AuctionsService,
    private readonly importRuns: ImportRunService,
  ) {}

  @Get()
  @UseGuards(ThrottlerGuard) // SC-04
  @Throttle({ default: SEARCH_RATE_LIMIT })
  @SkipThrottle({ origin: true }) // the matrícula link's per-address limit, not the search's
  // SPEC-005 BR-005-01, BR-005-05: public and identical for visitors and every account.
  @ApiOperation({
    summary:
      'Search active auctions: filters, sort and pages (AR-35). Same answer for visitors and accounts',
  })
  @ApiPaginatedResponse(AuctionResponseDto)
  async list(@Query() query: ListAuctionsQueryDto): Promise<Paginated<AuctionResponseDto>> {
    const { page, pageSize, ...filters } = query;
    const result = await this.auctions.query(filters, { page, pageSize });
    return mapPage(result, (auction) => new AuctionResponseDto(auction));
  }

  // SPEC-004 BR-004-24: public, shown wherever search results and property pages appear. Declared
  // before `:code`, which would otherwise read "last-update" as a property number.
  @Get('last-update')
  @ApiOperation({
    summary: 'When the last daily update finished (an instant; null before the first one)',
  })
  @ApiOkResponse({ type: LastUpdateResponseDto })
  async getLastUpdate(): Promise<LastUpdateResponseDto> {
    return new LastUpdateResponseDto(await this.importRuns.lastUpdateAt());
  }

  // AR-35 exemption (ARCHITECTURE §8): a lookup of a filter's options, needed whole. The options
  // are declared before `:code`, which would otherwise read "options" as a property number.
  @Get('options/cities')
  @UseGuards(ThrottlerGuard) // SC-04
  @Throttle({ default: SEARCH_RATE_LIMIT })
  @SkipThrottle({ origin: true }) // the matrícula link's per-address limit, not the search's
  @ApiOperation({ summary: 'Distinct cities of the active auctions of a state (BR-005-09)' })
  @ApiOkResponse({ type: CitiesResponseDto })
  async getCities(@Query() query: CitiesOptionsQueryDto): Promise<CitiesResponseDto> {
    return new CitiesResponseDto(await this.auctions.getCities(query.state));
  }

  // AR-35 exemption (ARCHITECTURE §8): a lookup of a filter's options, needed whole.
  @Get('options/property-types')
  @UseGuards(ThrottlerGuard) // SC-04
  @Throttle({ default: SEARCH_RATE_LIMIT })
  @SkipThrottle({ origin: true }) // the matrícula link's per-address limit, not the search's
  @ApiOperation({
    summary: 'Distinct property types of the active auctions, optionally of a state and cities',
  })
  @ApiOkResponse({ type: PropertyTypesResponseDto })
  async getPropertyTypes(
    @Query() query: PropertyTypesOptionsQueryDto,
  ): Promise<PropertyTypesResponseDto> {
    return new PropertyTypesResponseDto(
      await this.auctions.getPropertyTypes(query.state, query.city),
    );
  }

  // AR-35 exemption (ARCHITECTURE §8): a lookup of a filter's options, needed whole.
  @Get('neighborhoods')
  @UseGuards(ThrottlerGuard) // SC-04
  @Throttle({ default: SEARCH_RATE_LIMIT })
  @SkipThrottle({ origin: true }) // the matrícula link's per-address limit, not the search's
  @ApiOperation({
    summary: 'Distinct neighborhoods of active auctions in a state and any of several cities',
  })
  @ApiOkResponse({ type: NeighborhoodsResponseDto })
  async getNeighborhoods(@Query() query: NeighborhoodsQueryDto): Promise<NeighborhoodsResponseDto> {
    const neighborhoods = await this.auctions.getNeighborhoods(query.state, query.city);
    return new NeighborhoodsResponseDto(neighborhoods);
  }

  // AR-35 exemption (ARCHITECTURE §8): the sitemap lists every active auction by definition.
  @Get('sitemap/codes')
  @ApiOperation({ summary: 'Codes of every active auction, for the sitemap' })
  @ApiOkResponse({ type: SitemapCodesResponseDto })
  async getSitemapCodes(): Promise<SitemapCodesResponseDto> {
    const codes = await this.auctions.getAllCodes();
    return new SitemapCodesResponseDto(codes);
  }

  @Get(':code')
  @ApiOperation({ summary: 'One auction by its Caixa code, available or not (BR-004-17)' })
  @ApiOkResponse({ type: AuctionResponseDto })
  @ApiNotFoundResponse({ description: 'AUCTION_NOT_FOUND', type: ErrorResponseDto })
  async getAuction(@Param('code') code: string): Promise<AuctionResponseDto> {
    const auction = await this.auctions.findByCode(code);
    if (!auction) {
      throw new DomainError('AUCTION_NOT_FOUND');
    }
    return new AuctionResponseDto(auction);
  }
}
