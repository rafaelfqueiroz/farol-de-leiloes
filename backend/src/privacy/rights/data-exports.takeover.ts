// SPEC-001 DL-001-02, SPEC-010 BR-010-11: the take-over of an unconfirmed account cancels its live
// data exports: a queued one is not built, a ready one is no longer downloadable (its file is
// deleted by the hourly run), and the owner's own request creates a new one.
import { Injectable } from '@nestjs/common';
import type { ClientSession } from 'mongoose';
import {
  AccountTakeoverCleanup,
  type AccountTakeoverEffect,
} from '../../users/account-takeover-cleanup.js';
import { DataExportsRepository } from './data-exports.repository.js';

@Injectable()
export class DataExportsTakeover implements AccountTakeoverEffect {
  constructor(
    cleanup: AccountTakeoverCleanup,
    private readonly exports: DataExportsRepository,
  ) {
    cleanup.register(this);
  }

  async run(userId: string, session: ClientSession): Promise<void> {
    await this.exports.cancelLiveOf(userId, session);
  }
}
