// SPEC-008: a link as an e-mail of the stack would carry it. No e-mail carries one yet, so the
// journey seals its own, in the format of backend/src/notifications/unsubscribe-token.ts (change
// both together; a mismatch fails the journey), with the stack's throwaway key (compose.e2e.yml).
import { createCipheriv, hkdfSync, randomBytes } from 'node:crypto';

const E2E_LINK_KEY = 'e2e-only-unsubscribe-link-key-not-used-anywhere-else';

export function unsubscribeToken(accountId: string, kind: 'digest' | 'reminder'): string {
  const key = Buffer.from(hkdfSync('sha256', E2E_LINK_KEY, '', 'farol:unsubscribe-link:v1', 32));
  const version = Buffer.from([1]);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(version);
  const payload = Buffer.concat([
    Buffer.from(accountId, 'hex'),
    Buffer.from([kind === 'digest' ? 1 : 2]),
  ]);
  const sealed = Buffer.concat([cipher.update(payload), cipher.final()]);
  return Buffer.concat([version, iv, sealed, cipher.getAuthTag()]).toString('base64url');
}
