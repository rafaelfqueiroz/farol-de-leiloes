// SPEC-008 (#8): the links the server builds and reads, by its settings. With no key nothing is
// built and nothing is read (owner decision: the setting is optional). Keys are test values.
import { describe, expect, it } from 'vitest';
import { testConfigService } from '../../test/support/test-env.js';
import { UnsubscribeLinks } from './unsubscribe-links.js';
import { sealUnsubscribeToken } from './unsubscribe-token.js';

const ACCOUNT = '64b7f0000000000000000a01';
const KEY = 'current-link-signing-value-for-tests-0001';
const OLD_KEY = 'previous-link-signing-value-for-tests-002';

const links = (env: Record<string, string>) => new UnsubscribeLinks(testConfigService(env));

describe('UnsubscribeLinks', () => {
  it('builds the two addresses on the site’s origin, and reads them back', () => {
    const service = links({
      UNSUBSCRIBE_SECRET: KEY,
      FRONTEND_URL: 'https://farol.example.test/',
    });

    expect(service.isConfigured()).toBe(true);
    const built = service.linksFor(ACCOUNT, 'digest');

    const token = built?.headerUrl.split('/api/unsubscribe/')[1] ?? '';
    expect(built).toEqual({
      headerUrl: `https://farol.example.test/api/unsubscribe/${token}`,
      pageUrl: `https://farol.example.test/avisos/cancelar#${token}`,
    });
    expect(service.read(token)).toMatchObject({ accountId: ACCOUNT, kind: 'digest' });
  });

  it('SC-16: also reads what the previous key sealed, but builds with the current one', () => {
    const service = links({ UNSUBSCRIBE_SECRET: KEY, UNSUBSCRIBE_PREVIOUS_SECRET: OLD_KEY });

    expect(service.read(sealUnsubscribeToken(OLD_KEY, ACCOUNT, 'reminder'))).not.toBeNull();
    const token = service.linksFor(ACCOUNT, 'reminder')?.headerUrl.split('/').pop() ?? '';
    expect(links({ UNSUBSCRIBE_SECRET: KEY }).read(token)).not.toBeNull();
  });

  it('builds and reads nothing without a current key, whatever the previous one is', () => {
    const settings: Record<string, string>[] = [{}, { UNSUBSCRIBE_PREVIOUS_SECRET: OLD_KEY }];
    for (const env of settings) {
      const service = links(env);

      expect(service.isConfigured()).toBe(false);
      expect(service.linksFor(ACCOUNT, 'digest')).toBeUndefined();
      expect(service.read(sealUnsubscribeToken(OLD_KEY, ACCOUNT, 'digest'))).toBeNull();
    }
  });
});
