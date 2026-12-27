// SPEC-010 BR-010-08, BR-010-09, BR-010-15 / SC-27: what the saved-filters module holds about an
// account, for the export, the "my data" view and the purge (AR-09: through its own repository).
import { Injectable } from '@nestjs/common';
import type { AccessContext } from '../access/access-context.js';
import { listSection } from '../privacy/domain/export-document.js';
import { PersonalDataRegistry } from '../privacy/registry/personal-data-registry.js';
import type {
  CollectOptions,
  PersonalDataProvider,
} from '../privacy/contracts/personal-data-provider.js';
import { FilterDataResponseDto } from './dto/filter-data.dto.js';
import { fromStoredAlerts, fromStoredFilterData } from './saved-filters.mapper.js';
import { SavedFiltersRepository } from './saved-filters.repository.js';
import { SavedFilterEntity, type StoredFilterData } from './schemas/saved-filter.schema.js';

@Injectable()
export class SavedFiltersPersonalData implements PersonalDataProvider {
  readonly name = 'savedFilters';
  readonly models = [SavedFilterEntity.name];

  constructor(
    registry: PersonalDataRegistry,
    private readonly savedFilters: SavedFiltersRepository,
  ) {
    registry.register(this);
  }

  async collect(ctx: AccessContext, options?: CollectOptions): Promise<Record<string, unknown>> {
    const { items: found, total } = await this.savedFilters.findAllForExport(ctx, options?.limit);
    return listSection(
      found.map((saved) => {
        // A filter saved with no criteria is stored without its `filters` path (Mongoose drops an
        // empty object): the export shows it as empty, never fails on it.
        const filters = saved.filters ?? {};
        return {
          name: saved.name,
          // AR-17: money and the discount are strings, never a JS number.
          filters: exportedFilters(filters),
          createdAt: saved.createdAt,
          // SPEC-008 BR-008-14: the alert switch, read tolerantly (a filter from before SPEC-008 is off)
          ...fromStoredAlerts(saved),
        };
      }),
      total,
    );
  }

  async purge(userId: string): Promise<{ deleted: number }> {
    return { deleted: await this.savedFilters.purgeAccountByJob(userId) };
  }
}

function exportedFilters(stored: StoredFilterData): Record<string, unknown> {
  const shown = new FilterDataResponseDto(fromStoredFilterData(stored));
  // Only the keys that are held (BR-010-08: the export shows what is held)...
  const held = Object.fromEntries(Object.entries(shown).filter(([, value]) => value !== undefined));
  // ...except the two price bounds, which the export has always shown as null when not given
  // (the privacy export's contract, kept so its readers see no change).
  return { ...held, minPrice: shown.minPrice ?? null, maxPrice: shown.maxPrice ?? null };
}
