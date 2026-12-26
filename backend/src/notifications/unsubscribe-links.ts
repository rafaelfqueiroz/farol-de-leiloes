// SPEC-008 BR-008-12 (#8): the unsubscribe links by the server's settings. Without
// UNSUBSCRIBE_SECRET no link is built and none is read. The daily digest carries one
// (digest/digest-composer.service.ts), and so does the reminder e-mail
// (reminders/reminders.scheduler.ts).
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { unsubscribeUrls, type UnsubscribeKind } from './domain/unsubscribe.js';
import {
  openUnsubscribeToken,
  sealUnsubscribeToken,
  type OpenedLink,
} from './unsubscribe-token.js';

@Injectable()
export class UnsubscribeLinks {
  constructor(private readonly config: ConfigService<Env, true>) {}

  /** Whether a key is set, so links can be built and read. */
  isConfigured(): boolean {
    return Boolean(this.config.get('UNSUBSCRIBE_SECRET', { infer: true }));
  }

  /** The addresses of one new link for the account, or undefined when no key is set. */
  linksFor(
    accountId: string,
    kind: UnsubscribeKind,
  ): { headerUrl: string; pageUrl: string } | undefined {
    const secret = this.config.get('UNSUBSCRIBE_SECRET', { infer: true });
    if (!secret) return undefined;
    return unsubscribeUrls(
      this.config.get('FRONTEND_URL', { infer: true }),
      sealUnsubscribeToken(secret, accountId, kind),
    );
  }

  /** What a token stands for, or null. The previous key counts only beside a current one. */
  read(token: string): OpenedLink | null {
    const secret = this.config.get('UNSUBSCRIBE_SECRET', { infer: true });
    if (!secret) return null;
    const previous = this.config.get('UNSUBSCRIBE_PREVIOUS_SECRET', { infer: true });
    return openUnsubscribeToken(previous ? [secret, previous] : [secret], token);
  }
}
