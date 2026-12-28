// SPEC-011 BR-011-43: what `npm run offices:pass-ownership` needs besides its environment and its
// connection (PassOwnershipRootModule). No HTTP server, no scheduler and none of the jobs.
//
// AccessModule loads SubscriptionsModule, which registers the release of the former payer with
// OfficeOwnerChangeRegistry (BR-012-31) and binds the source that says who owns an office. The command
// uses that release and that binding, whatever it is, as the API does: `offices` never imports
// `subscriptions` (AR-54).
import { Module } from '@nestjs/common';
import { AccessModule } from '../../access/access.module.js';
import { RelationshipsStoreModule } from '../../access/relationships/relationships-store.module.js';
import { CommonModule } from '../../common/common.module.js';
import { UsersModule } from '../../users/users.module.js';
import { OfficesCoreModule } from '../offices-core.module.js';
import { PassOwnershipCommand } from './pass-ownership.command.js';

@Module({
  imports: [CommonModule, UsersModule, RelationshipsStoreModule, OfficesCoreModule, AccessModule],
  providers: [PassOwnershipCommand],
})
export class PassOwnershipModule {}
