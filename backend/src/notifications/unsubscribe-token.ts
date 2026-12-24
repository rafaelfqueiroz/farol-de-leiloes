// SPEC-008 (#8): the token of an unsubscribe link. AES-256-GCM over the version, the account id and
// the kind: it can be read and made only with the server's key, so nothing is stored for it and the
// address holds no personal data. The key is derived from UNSUBSCRIBE_SECRET (HKDF), and the previous
// secret is still accepted while the links it sealed are in people's mailboxes.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import {
  decodeUnsubscribePayload,
  encodeUnsubscribePayload,
  type UnsubscribeKind,
} from './domain/unsubscribe.js';

const VERSION = 1;
const IV_BYTES = 12;
const TAG_BYTES = 16;
/** version | iv | 13 sealed bytes | tag: 42 bytes, 56 base64url characters with no spare bits. */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{56}$/;

export interface OpenedLink {
  readonly accountId: string;
  readonly kind: UnsubscribeKind;
  /** Names this one link (its random IV): what undo ties a change to. Not secret. */
  readonly link: string;
}

function keyOf(secret: string): Buffer {
  return Buffer.from(hkdfSync('sha256', secret, '', 'farol:unsubscribe-link:v1', 32));
}

export function sealUnsubscribeToken(
  secret: string,
  accountId: string,
  kind: UnsubscribeKind,
): string {
  const iv = randomBytes(IV_BYTES);
  const version = Buffer.from([VERSION]);
  const cipher = createCipheriv('aes-256-gcm', keyOf(secret), iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(version);
  const sealed = Buffer.concat([
    cipher.update(encodeUnsubscribePayload(accountId, kind)),
    cipher.final(),
  ]);
  return Buffer.concat([version, iv, sealed, cipher.getAuthTag()]).toString('base64url');
}

/** The link a token stands for, or null: not ours, changed, of another version or key. */
export function openUnsubscribeToken(secrets: readonly string[], token: string): OpenedLink | null {
  if (!TOKEN_SHAPE.test(token)) return null;
  const bytes = Buffer.from(token, 'base64url');
  if (bytes[0] !== VERSION) return null;
  const iv = bytes.subarray(1, 1 + IV_BYTES);
  for (const secret of secrets) {
    const decipher = createDecipheriv('aes-256-gcm', keyOf(secret), iv, {
      authTagLength: TAG_BYTES,
    });
    decipher.setAAD(bytes.subarray(0, 1));
    decipher.setAuthTag(bytes.subarray(-TAG_BYTES));
    let payload: Buffer;
    try {
      payload = Buffer.concat([
        decipher.update(bytes.subarray(1 + IV_BYTES, -TAG_BYTES)),
        decipher.final(),
      ]);
    } catch {
      continue; // another key, or a changed token: the tag does not match
    }
    const content = decodeUnsubscribePayload(payload);
    return content && { ...content, link: iv.toString('base64url') };
  }
  return null;
}
