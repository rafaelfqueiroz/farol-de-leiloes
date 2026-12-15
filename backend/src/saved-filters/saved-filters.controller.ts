import { Throttle } from '@nestjs/throttler';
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
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { SavedFiltersService } from './saved-filters.service.js';
import type { AccessContext } from '../access/access-context.js';
import { Access } from '../access/decorators/access.decorator.js';
import { ApiJwtAuth } from '../auth/decorators/api-jwt-auth.decorator.js';
import { ApiConfirmedEmail } from '../auth/decorators/api-confirmed-email.decorator.js';
import { ConfirmedEmailGuard } from '../auth/guards/confirmed-email.guard.js';
import { SavedFilterResponseDto } from './dto/saved-filter-response.dto.js';
import { SetSavedFilterAlertsDto } from './dto/set-saved-filter-alerts.dto.js';
import {
  SAVED_FILTER_ALERTS_RATE_LIMIT,
  SavedFiltersAccountThrottlerGuard,
} from './saved-filters-throttler.module.js';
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

  @Patch(':id/alerts')
  @UseGuards(SavedFiltersAccountThrottlerGuard) // SC-04: per account
  @Throttle({ default: SAVED_FILTER_ALERTS_RATE_LIMIT }) // SC-04: 10 a minute, it reads the catalogue
  @ApiOperation({
    summary: 'Turn the alerts of a saved filter on or off (SPEC-008 BR-008-14, BR-008-15)',
    description:
      'Turning on records the active properties matching the filter now as already known ' +
      '(they are not reported as new); turning on again, or off again, changes nothing. ' +
      'Turning off ends the alerts and forgets what was known. Deleting the filter also ends them.',
  })
  @ApiOkResponse({ type: SavedFilterResponseDto })
  @ApiNotFoundResponse({
    description: 'SAVED_FILTER_NOT_FOUND (also for another account’s id, AR-14)',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'TOO_MANY_REQUESTS: more than 10 alert switches a minute for one account (SC-04)',
    type: ErrorResponseDto,
  })
  @ApiBadRequestResponse({
    description:
      'VALIDATION_FAILED: `enabled` is not a boolean, or (turning on) the saved criteria are ' +
      'outside what the search accepts today, so the matching properties cannot be read; the ' +
      'alerts stay off',
    type: ErrorResponseDto,
  })
  async setAlerts(
    @Access() access: AccessContext,
    @Param('id') id: string,
    @Body() body: SetSavedFilterAlertsDto,
  ): Promise<SavedFilterResponseDto> {
    return new SavedFilterResponseDto(
      await this.savedFiltersService.setAlerts(access, id, body.enabled),
    );
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a saved filter and end its alerts (BR-007-11, BR-008-14)' })
  @ApiNoContentResponse({ description: 'Deleted' })
  @ApiNotFoundResponse({ description: 'SAVED_FILTER_NOT_FOUND', type: ErrorResponseDto })
  async delete(@Access() access: AccessContext, @Param('id') id: string): Promise<void> {
    await this.savedFiltersService.delete(access, id);
  }
}
