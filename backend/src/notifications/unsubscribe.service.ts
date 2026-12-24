// SPEC-008 BR-008-12 (#8, frames F5a-F5d): what an unsubscribe link does. There is no session: the
// token says which account and which kind, and every link that is not good gets the one same
// refusal (SC-05). SC-15: nothing here is logged, neither the token nor the account.
import { Injectable } from '@nestjs/common';
import { Clock } from '../common/clock/clock.js';
import { DomainError } from '../common/errors/domain-error.js';
import { UsersService } from '../users/users.service.js';
import {
  eventsStillOn,
  eventsToRestore,
  isKindOff,
  type UnsubscribeKind,
} from './domain/unsubscribe.js';
import { NotificationPreferencesRepository } from './notification-preferences.repository.js';
import { UnsubscribeLinks } from './unsubscribe-links.js';
import type { OpenedLink } from './unsubscribe-token.js';

@Injectable()
export class UnsubscribeService {
  constructor(
    private readonly links: UnsubscribeLinks,
    private readonly preferences: NotificationPreferencesRepository,
    private readonly users: UsersService,
    private readonly clock: Clock,
  ) {}

  /** What the page shows before anything is pressed. Changes nothing (choice 13 A). */
  async status(token: string): Promise<{ kind: UnsubscribeKind; off: boolean }> {
    const { accountId, kind } = await this.open(token);
    const stored = await this.preferences.findAllOfAccountByUnsubscribeLink(accountId);
    return { kind, off: isKindOff(kind, stored) };
  }

  /** The mail program's own button (RFC 8058): turns the kind off; the same answer either way. */
  async oneClick(token: string): Promise<void> {
    await this.turnOff(await this.open(token));
  }

  /** The page's button. `undoable`: this link turned something off that it can still give back. */
  async confirm(token: string): Promise<{ kind: UnsubscribeKind; undoable: boolean }> {
    const opened = await this.open(token);
    const { accountId, kind, link } = opened;
    await this.turnOff(opened);
    const stored = await this.preferences.findAllOfAccountByUnsubscribeLink(accountId);
    return { kind, undoable: eventsToRestore(kind, stored, link).length > 0 };
  }

  /** Turns on again only what this link turned off (owner decision of 2026-12-23). */
  async undo(token: string): Promise<{ kind: UnsubscribeKind; off: boolean }> {
    const { accountId, kind, link } = await this.open(token);
    const stored = await this.preferences.findAllOfAccountByUnsubscribeLink(accountId);
    const events = eventsToRestore(kind, stored, link);
    if (events.length > 0) {
      await this.preferences.restoreByUnsubscribeLink(accountId, events, {
        at: this.clock.now(),
        link,
      });
    }
    const after = await this.preferences.findAllOfAccountByUnsubscribeLink(accountId);
    return { kind, off: isKindOff(kind, after) };
  }

  /** Only the preference changes: scheduled reminders are cancelled at their send time (14 A). */
  private async turnOff({ accountId, kind, link }: OpenedLink): Promise<void> {
    const stored = await this.preferences.findAllOfAccountByUnsubscribeLink(accountId);
    const events = eventsStillOn(kind, stored);
    if (events.length === 0) return;
    await this.preferences.turnOffByUnsubscribeLink(accountId, events, {
      at: this.clock.now(),
      link,
    });
  }

  /**
   * The link's account and kind. A token that does not open and an account that is gone or closed
   * are one refusal. A deactivated account may still stop its e-mails.
   */
  private async open(token: string): Promise<OpenedLink> {
    const opened = this.links.read(token);
    const account = opened ? await this.users.findById(opened.accountId) : null;
    if (!opened || !account || account.status === 'closed') {
      throw new DomainError('UNSUBSCRIBE_LINK_INVALID');
    }
    return opened;
  }
}
