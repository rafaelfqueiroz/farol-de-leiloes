// SPEC-008 / SPEC-010 BR-010-08, BR-010-09, BR-010-15 / SC-27: what the daily digest keeps about an
// account, for the export, the "my data" view and the purge (AR-09: through its own repository).
// What was sent is in the delivery log; this is where the account's next digest starts. The claim
// token is the server's own and is not about the person.
import { Injectable } from '@nestjs/common';
import type { AccessContext } from '../../access/access-context.js';
import { listSection } from '../../privacy/domain/export-document.js';
import { PersonalDataRegistry } from '../../privacy/registry/personal-data-registry.js';
import type {
  CollectOptions,
  PersonalDataProvider,
} from '../../privacy/contracts/personal-data-provider.js';
import { DigestDeliveriesRepository } from './digest-deliveries.repository.js';
import { DigestDeliveryEntity } from './schemas/digest-delivery.schema.js';

@Injectable()
export class DigestDeliveriesPersonalData implements PersonalDataProvider {
  readonly name = 'digestDeliveries';
  readonly models = [DigestDeliveryEntity.name];

  constructor(
    registry: PersonalDataRegistry,
    private readonly deliveries: DigestDeliveriesRepository,
  ) {
    registry.register(this);
  }

  async collect(ctx: AccessContext, options?: CollectOptions): Promise<Record<string, unknown>> {
    const { items, total } = await this.deliveries.findAllForExport(ctx, options?.limit);
    return listSection(
      items.map((row) => ({
        day: row.day,
        state: row.state,
        outcome: row.outcome,
        coveredUpTo: row.cutoffAt,
      })),
      total,
    );
  }

  async purge(userId: string): Promise<{ deleted: number }> {
    return { deleted: await this.deliveries.purgeAccountByJob(userId) };
  }
}
