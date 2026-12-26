// SPEC-001 DL-001-02, SPEC-008 BR-008-04: the take-over of an unconfirmed account puts its
// preferences back to the defaults. A default is the absence of a row, so the rows go, each with its
// record of changes.
import { Injectable } from '@nestjs/common';
import type { ClientSession } from 'mongoose';
import {
  AccountTakeoverCleanup,
  type AccountTakeoverEffect,
} from '../users/account-takeover-cleanup.js';
import { NotificationPreferencesRepository } from './notification-preferences.repository.js';

@Injectable()
export class NotificationPreferencesTakeover implements AccountTakeoverEffect {
  constructor(
    cleanup: AccountTakeoverCleanup,
    private readonly preferences: NotificationPreferencesRepository,
  ) {
    cleanup.register(this);
  }

  async run(userId: string, session: ClientSession): Promise<void> {
    await this.preferences.deleteAllOfAccountByTakeover(userId, session);
  }
}
