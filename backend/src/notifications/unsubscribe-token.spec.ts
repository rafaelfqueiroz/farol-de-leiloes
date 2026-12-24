// SPEC-008 (#8): the link's token is authenticated encryption over the version, the account and the
// kind, so nothing is stored for it and nothing personal is in the address. Keys are test values.
import { describe, expect, it } from 'vitest';
import { openUnsubscribeToken, sealUnsubscribeToken } from './unsubscribe-token.js';

const ACCOUNT = '64b7f0000000000000000a01';
const KEY = 'current-link-signing-value-for-tests-0001';
const OLD_KEY = 'previous-link-signing-value-for-tests-002';

describe('the unsubscribe link token', () => {
  it('opens to the account and the kind it was sealed with, and names its own link', () => {
    const token = sealUnsubscribeToken(KEY, ACCOUNT, 'reminder');

    const opened = openUnsubscribeToken([KEY], token);

    expect(opened).toMatchObject({ accountId: ACCOUNT, kind: 'reminder' });
    expect(opened?.link).toMatch(/^[A-Za-z0-9_-]{16}$/);
  });

  it('is URL-safe, of one length, and holds neither the account id nor the kind in clear', () => {
    const token = sealUnsubscribeToken(KEY, ACCOUNT, 'digest');

    expect(token).toMatch(/^[A-Za-z0-9_-]{56}$/);
    const bytes = Buffer.from(token, 'base64url');
    expect(bytes.toString('hex')).not.toContain(ACCOUNT);
    expect(bytes.toString('latin1')).not.toContain('digest');
  });

  it('is different each time, so two e-mails hold two links', () => {
    const first = sealUnsubscribeToken(KEY, ACCOUNT, 'digest');
    const second = sealUnsubscribeToken(KEY, ACCOUNT, 'digest');

    expect(first).not.toBe(second);
    expect(openUnsubscribeToken([KEY], first)?.link).not.toBe(
      openUnsubscribeToken([KEY], second)?.link,
    );
  });

  it('SC-16: a token sealed with the previous key still opens while it is accepted', () => {
    const token = sealUnsubscribeToken(OLD_KEY, ACCOUNT, 'digest');

    expect(openUnsubscribeToken([KEY, OLD_KEY], token)).toMatchObject({ accountId: ACCOUNT });
    expect(openUnsubscribeToken([KEY], token)).toBeNull();
  });

  it('refuses every changed character', () => {
    const token = sealUnsubscribeToken(KEY, ACCOUNT, 'digest');

    for (let index = 0; index < token.length; index += 1) {
      const changed = token[index] === 'A' ? 'B' : 'A';
      const tampered = token.slice(0, index) + changed + token.slice(index + 1);
      expect(openUnsubscribeToken([KEY], tampered), `character ${index}`).toBeNull();
    }
  });

  it.each([
    ['empty', ''],
    ['short', 'abc'],
    ['not base64url', `${'a'.repeat(55)}=`],
    ['too long', 'a'.repeat(57)],
    [
      'of another version',
      Buffer.concat([Buffer.from([2]), Buffer.alloc(41)]).toString('base64url'),
    ],
  ])('refuses a value that is %s', (_name, value) => {
    expect(openUnsubscribeToken([KEY], value)).toBeNull();
  });

  it('opens nothing when no key is set', () => {
    expect(openUnsubscribeToken([], sealUnsubscribeToken(KEY, ACCOUNT, 'digest'))).toBeNull();
  });
});
