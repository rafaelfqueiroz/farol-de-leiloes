// SPEC-010 BR-010-01 (#182): an account whose sign-up never completed is removed (the rollback, or a
// later sign-up replacing an abandoned one), and the acceptance and WhatsApp rows written for it go
// with it. They prove nothing: nobody ever had that account. This is the one delete of those
// insert-only records, and its only caller is AuthService, after it removed the account.
import { Injectable } from '@nestjs/common';
import { UsersService } from '../users/users.service.js';
import { ConsentsRepository } from './consents.repository.js';
import { WhatsappConsentRepository } from './whatsapp-consent.repository.js';

@Injectable()
export class UnfinishedSignupRecordsService {
  constructor(
    private readonly consents: ConsentsRepository,
    private readonly whatsapp: WhatsappConsentRepository,
    private readonly users: UsersService,
  ) {}

  /**
   * Deletes the rows of `userId` ONLY when no account has that id, so it can never delete the proof
   * of an account that exists: a living one, a pending one, or a purged one (its tombstone stays).
   * Ids are never reused, so an account that is gone stays gone. Both collections are attempted;
   * the first failure is rethrown.
   */
  async discard(userId: string): Promise<void> {
    if ((await this.users.findById(userId)) !== null) return;
    const results = await Promise.allSettled([
      this.consents.deleteOfRemovedSignup(userId),
      this.whatsapp.deleteOfRemovedSignup(userId),
    ]);
    const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed) throw failed.reason;
  }
}
