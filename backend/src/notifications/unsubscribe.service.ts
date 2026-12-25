// SPEC-008 BR-008-12, BR-008-37, BR-008-38 (#8, frames F5a-F5d): what an unsubscribe link does. There is no session: the
// token says which account and which kind, and every link that is not good gets the one same
// refusal (SC-05). SC-15: nothing here is logged, neither the token nor the account.
import { Injectable } from '@nestjs/common';
import { Clock } from '../common/clock/clock.js';
import { DomainError } from '../common/errors/domain-error.js';
import { UsersService } from '../users/users.service.js';
import { isKindOff, unsubscribeEventsOf, type UnsubscribeKind } from './domain/unsubscribe.js';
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

  /** BR-008-37: what the page shows on opening. Changes nothing. */
  async status(token: string): Promise<{ kind: UnsubscribeKind; off: boolean }> {
    const { accountId, kind } = await this.open(token);
    const stored = await this.preferences.findAllOfAccountByUnsubscribeLink(accountId);
    return { kind, off: isKindOff(kind, stored) };
  }

  /** BR-008-37: the mail program's own button (RFC 8058) acts at once; the same answer either way. */
  async oneClick(token: string): Promise<void> {
    await this.turnOff(await this.open(token));
  }

  /** The page's button. */
  async confirm(token: string): Promise<{ kind: UnsubscribeKind }> {
    const opened = await this.open(token);
    await this.turnOff(opened);
    return { kind: opened.kind };
  }

  /** Only the preference changes: scheduled reminders are cancelled at their send time (BR-008-38). */
  private async turnOff({ accountId, kind }: OpenedLink): Promise<void> {
    await this.preferences.turnOffByUnsubscribeLink(
      accountId,
      unsubscribeEventsOf(kind),
      this.clock.now(),
    );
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
