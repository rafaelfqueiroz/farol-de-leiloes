// SPEC-010 BR-010-08, BR-010-09, BR-010-15 / SC-27: the notification preferences an account changed,
// for the export, the "my data" view and the purge (AR-09: through the module's own repository).
import { Injectable } from '@nestjs/common';
import type { AccessContext } from '../access/access-context.js';
import { listSection } from '../privacy/domain/export-document.js';
import { PersonalDataRegistry } from '../privacy/registry/personal-data-registry.js';
import type {
  CollectOptions,
  PersonalDataProvider,
} from '../privacy/registry/personal-data-provider.js';
import { NotificationPreferencesRepository } from './notification-preferences.repository.js';
import { NotificationPreferenceEntity } from './schemas/notification-preference.schema.js';

@Injectable()
export class NotificationPreferencesPersonalData implements PersonalDataProvider {
  readonly name = 'notificationPreferences';
  readonly models = [NotificationPreferenceEntity.name];

  constructor(
    registry: PersonalDataRegistry,
    private readonly preferences: NotificationPreferencesRepository,
  ) {
    registry.register(this);
  }

  async collect(ctx: AccessContext, options?: CollectOptions): Promise<Record<string, unknown>> {
    const { items, total } = await this.preferences.findAllForExport(ctx, options?.limit);
    return listSection(
      items.map((row) => ({
        eventType: row.eventType,
        channel: row.channel,
        enabled: row.enabled,
        changedAt: row.updatedAt ?? null,
        // BR-008-12: the record of changes. The link id is the server's own and says nothing of the
        // person, so it stays out.
        ...(row.history?.length
          ? { history: row.history.map(({ enabled, at, source }) => ({ enabled, at, source })) }
          : {}),
      })),
      total,
    );
  }

  async purge(userId: string): Promise<{ deleted: number }> {
    return { deleted: await this.preferences.purgeAccountByJob(userId) };
  }
}
