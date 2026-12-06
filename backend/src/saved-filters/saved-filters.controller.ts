import {
  Controller,
  UseGuards,
  Get,
  Post,
  Delete,
  Patch,
  Body,
  Param,
  Query,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { SavedFiltersService } from './saved-filters.service.js';
import type { AccessContext } from '../access/access-context.js';
import { Access } from '../access/decorators/access.decorator.js';
import { ApiJwtAuth } from '../auth/decorators/api-jwt-auth.decorator.js';
import { ApiConfirmedEmail } from '../auth/decorators/api-confirmed-email.decorator.js';
import { ConfirmedEmailGuard } from '../auth/guards/confirmed-email.guard.js';
import { SavedFilterResponseDto } from './dto/saved-filter-response.dto.js';
import { RenameSavedFilterDto } from './dto/rename-saved-filter.dto.js';
import { CreateSavedFilterDto } from './dto/create-saved-filter.dto.js';
import { ApiErrorResponses } from '../common/errors/api-error-responses.decorator.js';
import { ErrorResponseDto } from '../common/errors/error-response.dto.js';
import { ApiPaginatedResponse } from '../common/pagination/api-paginated-response.decorator.js';
import { PaginationQueryDto } from '../common/pagination/pagination-query.dto.js';
import { mapPage, type Paginated } from '../common/pagination/paginated.js';

@ApiTags('saved-filters')
@ApiErrorResponses()
@ApiJwtAuth()
@ApiConfirmedEmail()
@UseGuards(ConfirmedEmailGuard) // BR-001-04: server-side, not only the frontend banner
@Controller('saved-filters')
export class SavedFiltersController {
  constructor(private readonly savedFiltersService: SavedFiltersService) {}

  @Get()
  @ApiOperation({ summary: 'The signed-in user saved filters, newest first (paginated, AR-35)' })
  @ApiPaginatedResponse(SavedFilterResponseDto, {
    limit: {
      type: 'integer',
      minimum: 1,
      description: 'The most saved filters one account may keep (SAVED_FILTERS_MAX_PER_USER)',
    },
  })
  async findAll(
    @Access() access: AccessContext,
    @Query() query: PaginationQueryDto,
  ): Promise<Paginated<SavedFilterResponseDto> & { limit: number }> {
    const page = await this.savedFiltersService.findPage(access, query);
    return {
      ...mapPage(page, (filter) => new SavedFilterResponseDto(filter)),
      limit: page.limit,
    };
  }

  @Post()
  @ApiOperation({ summary: 'Save the current search filters under a name' })
  @ApiCreatedResponse({ type: SavedFilterResponseDto })
  @ApiConflictResponse({
    description:
      'SAVED_FILTER_NAME_TAKEN (the name, ignoring case and spaces, is already one of the ' +
      "user's) or SAVED_FILTER_LIMIT_REACHED (the limit holds however many requests race)",
    type: ErrorResponseDto,
  })
  async create(
    @Access() access: AccessContext,
    @Body() body: CreateSavedFilterDto,
  ): Promise<SavedFilterResponseDto> {
    const filter = await this.savedFiltersService.create(
      access,
      body.name,
      body.filters.toFilterData(),
    );
    return new SavedFilterResponseDto(filter);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Rename a saved filter (BR-007-11); its criteria never change' })
  @ApiOkResponse({ type: SavedFilterResponseDto })
  @ApiNotFoundResponse({
    description: 'SAVED_FILTER_NOT_FOUND (also for another account’s id, AR-14)',
    type: ErrorResponseDto,
  })
  @ApiConflictResponse({ description: 'SAVED_FILTER_NAME_TAKEN', type: ErrorResponseDto })
  async rename(
    @Access() access: AccessContext,
    @Param('id') id: string,
    @Body() body: RenameSavedFilterDto,
  ): Promise<SavedFilterResponseDto> {
    return new SavedFilterResponseDto(await this.savedFiltersService.rename(access, id, body.name));
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a saved filter' })
  @ApiNoContentResponse({ description: 'Deleted' })
  @ApiNotFoundResponse({ description: 'SAVED_FILTER_NOT_FOUND', type: ErrorResponseDto })
  async delete(@Access() access: AccessContext, @Param('id') id: string): Promise<void> {
    await this.savedFiltersService.delete(access, id);
  }
}
