// SPEC-010 BR-010-08, BR-010-09, BR-010-15 / SC-27: what the reminders module holds about an account
// (the reminders), for the export, the "my data" view and the purge (AR-09: through its own
// repository). The delivery log is in notification-logs.personal-data.ts.
import { Injectable } from '@nestjs/common';
import type { AccessContext } from '../access/access-context.js';
import { listSection } from '../privacy/domain/export-document.js';
import { PersonalDataRegistry } from '../privacy/registry/personal-data-registry.js';
import type {
  CollectOptions,
  PersonalDataProvider,
} from '../privacy/contracts/personal-data-provider.js';
import { RemindersRepository } from './reminders.repository.js';
import { ReminderEntity } from './schemas/reminder.schema.js';

@Injectable()
export class RemindersPersonalData implements PersonalDataProvider {
  readonly name = 'reminders';
  readonly models = [ReminderEntity.name];

  constructor(
    registry: PersonalDataRegistry,
    private readonly reminders: RemindersRepository,
  ) {
    registry.register(this);
  }

  async collect(ctx: AccessContext, options?: CollectOptions): Promise<Record<string, unknown>> {
    const { items: found, total } = await this.reminders.findAllForExport(ctx, options?.limit);
    return listSection(
      found.map((reminder) => ({
        // SPEC-007 (AR-28 contract): the reminder's own fields; the legacy channel, scheduledAt
        // and status are gone (migration 0019).
        auctionCode: reminder.auctionCode ?? reminder.auction?.code ?? null,
        roundLabel: reminder.roundLabel ?? null,
        dateAt: reminder.dateAt ?? null,
        leadMinutes: reminder.leadMinutes ?? null,
        sendAt: reminder.sendAt,
        state: reminder.state,
        cancelReason: reminder.cancelReason ?? null,
        sentAt: reminder.sentAt ?? null,
        description: reminder.description ?? null,
        createdAt: reminder.createdAt,
      })),
      total,
    );
  }

  async purge(userId: string): Promise<{ deleted: number }> {
    return { deleted: await this.reminders.purgeAccountByJob(userId) };
  }
}
