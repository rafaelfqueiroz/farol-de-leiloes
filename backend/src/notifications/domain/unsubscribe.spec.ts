// SPEC-008 (#8, owner decisions of 2026-12-22 to 24): what a one-click unsubscribe link says and
// does. Pure: the kinds and their events, what a click turns off, the bytes the token seals and the
// two addresses built from it.
import { describe, expect, it } from 'vitest';
import {
  decodeUnsubscribePayload,
  encodeUnsubscribePayload,
  eventsStillOn,
  isKindOff,
  MAX_PREFERENCE_HISTORY,
  PREFERENCE_SOURCES,
  UNSUBSCRIBE_KINDS,
  unsubscribeEventsOf,
  unsubscribeUrls,
  type UnsubscribeKind,
} from './unsubscribe.js';

const ACCOUNT = '64b7f0000000000000000a01';

const off = (eventType: string) => ({ eventType, channel: 'EMAIL', enabled: false });
const on = (eventType: string) => ({ eventType, channel: 'EMAIL', enabled: true });

describe('BR-008-12: what one click turns off is the kind of e-mail it came from', () => {
  it('knows the two optional kinds and their events', () => {
    expect(UNSUBSCRIBE_KINDS).toEqual(['digest', 'reminder']);
    expect(unsubscribeEventsOf('digest')).toEqual([
      'SAVED_FILTER_NEW_PROPERTIES',
      'FOLLOWED_PROPERTY_CHANGE',
    ]);
    expect(unsubscribeEventsOf('reminder')).toEqual(['PROPERTY_DATE_REMINDER']);
  });

  it('records the two places a preference is changed from', () => {
    expect(PREFERENCE_SOURCES).toEqual(['ONE_CLICK', 'PREFERENCES_PAGE']);
    expect(MAX_PREFERENCE_HISTORY).toBe(20);
  });

  it('counts every event of the kind as on until a stored choice says off (BR-008-04)', () => {
    expect(eventsStillOn('digest', [])).toEqual([
      'SAVED_FILTER_NEW_PROPERTIES',
      'FOLLOWED_PROPERTY_CHANGE',
    ]);
    expect(isKindOff('digest', [])).toBe(false);
  });

  it('a digest with one event already off still has the other to turn off', () => {
    const stored = [off('FOLLOWED_PROPERTY_CHANGE'), off('PROPERTY_DATE_REMINDER')];

    expect(eventsStillOn('digest', stored)).toEqual(['SAVED_FILTER_NEW_PROPERTIES']);
    expect(isKindOff('digest', stored)).toBe(false);
  });

  it('is off only when every event of the kind is off', () => {
    const stored = [off('FOLLOWED_PROPERTY_CHANGE'), off('SAVED_FILTER_NEW_PROPERTIES')];

    expect(isKindOff('digest', stored)).toBe(true);
    expect(eventsStillOn('digest', stored)).toEqual([]);
    expect(isKindOff('reminder', stored)).toBe(false);
    expect(isKindOff('reminder', [off('PROPERTY_DATE_REMINDER')])).toBe(true);
    expect(isKindOff('reminder', [on('PROPERTY_DATE_REMINDER')])).toBe(false);
  });
});

describe('the sealed payload: the account and the kind, nothing else', () => {
  it.each(UNSUBSCRIBE_KINDS)('round-trips the %s kind in 13 bytes', (kind: UnsubscribeKind) => {
    const bytes = encodeUnsubscribePayload(ACCOUNT, kind);

    expect(bytes).toHaveLength(13);
    expect(decodeUnsubscribePayload(bytes)).toEqual({ accountId: ACCOUNT, kind });
  });

  it('refuses an account id that is not one', () => {
    expect(() => encodeUnsubscribePayload('ana@example.test', 'digest')).toThrow();
  });

  it('reads nothing out of bytes of another length or an unknown kind', () => {
    const bytes = encodeUnsubscribePayload(ACCOUNT, 'digest');

    expect(decodeUnsubscribePayload(bytes.slice(0, 12))).toBeNull();
    expect(decodeUnsubscribePayload(Uint8Array.from([...bytes.slice(0, 12), 9]))).toBeNull();
  });
});

describe('the two addresses of a link (RFC 8058)', () => {
  it('posts to the site API and opens the page with the token in the fragment, which no server sees', () => {
    expect(unsubscribeUrls('https://farol.example.test', 'abc_DEF-123')).toEqual({
      headerUrl: 'https://farol.example.test/api/unsubscribe/abc_DEF-123',
      pageUrl: 'https://farol.example.test/avisos/cancelar#abc_DEF-123',
    });
  });
});
