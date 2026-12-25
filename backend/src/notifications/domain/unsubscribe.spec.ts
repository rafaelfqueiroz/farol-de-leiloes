// SPEC-008 (#8, owner decisions of 2026-12-22 to 24): what a one-click unsubscribe link says and
// does. Pure: the kinds and their events, what a click turns off, what undo may give back, the
// bytes the token seals and the two addresses built from it.
import { describe, expect, it } from 'vitest';
import {
  decodeUnsubscribePayload,
  encodeUnsubscribePayload,
  eventsStillOn,
  eventsToRestore,
  isKindOff,
  MAX_PREFERENCE_HISTORY,
  PREFERENCE_SOURCES,
  UNDO_WINDOW_MS,
  UNSUBSCRIBE_KINDS,
  unsubscribeEventsOf,
  unsubscribeUrls,
  type PreferenceHistoryEntry,
  type UnsubscribeKind,
} from './unsubscribe.js';

const ACCOUNT = '64b7f0000000000000000a01';
const LINK = 'link-of-this-e-mail';
const AT = new Date('2026-12-24T12:00:00.000Z');

const off = (eventType: string) => ({ eventType, channel: 'EMAIL', enabled: false });
const on = (eventType: string) => ({ eventType, channel: 'EMAIL', enabled: true });
const by = (link: string | undefined, enabled: boolean): PreferenceHistoryEntry => ({
  enabled,
  at: AT,
  source: link === undefined ? 'PREFERENCES_PAGE' : 'ONE_CLICK',
  ...(link === undefined ? {} : { link }),
});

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

describe('BR-008-37: undo gives back only what that link turned off', () => {
  it('restores the events whose latest change is this link turning them off', () => {
    const rows = [
      { ...off('SAVED_FILTER_NEW_PROPERTIES'), history: [by(LINK, false)] },
      // turned off before, on the preferences page: not this link's to give back
      { ...off('FOLLOWED_PROPERTY_CHANGE'), history: [by(undefined, false)] },
    ];

    expect(eventsToRestore('digest', rows, LINK, AT)).toEqual(['SAVED_FILTER_NEW_PROPERTIES']);
  });

  it('restores nothing changed since, by another link or with no history', () => {
    const changedSince = [
      { ...off('PROPERTY_DATE_REMINDER'), history: [by(LINK, false), by(undefined, false)] },
    ];
    const another = [{ ...off('PROPERTY_DATE_REMINDER'), history: [by('another', false)] }];
    const onAgain = [
      { ...on('PROPERTY_DATE_REMINDER'), history: [by(LINK, false), by(undefined, true)] },
    ];

    expect(eventsToRestore('reminder', changedSince, LINK, AT)).toEqual([]);
    expect(eventsToRestore('reminder', another, LINK, AT)).toEqual([]);
    expect(eventsToRestore('reminder', onAgain, LINK, AT)).toEqual([]);
    expect(eventsToRestore('reminder', [off('PROPERTY_DATE_REMINDER')], LINK, AT)).toEqual([]);
    expect(
      eventsToRestore('reminder', [{ ...off('PROPERTY_DATE_REMINDER'), history: [] }], LINK, AT),
    ).toEqual([]);
    expect(eventsToRestore('reminder', [], LINK, AT)).toEqual([]);
  });

  it('restores only for 24 hours after the link’s own off', () => {
    const rows = [{ ...off('PROPERTY_DATE_REMINDER'), history: [by(LINK, false)] }];
    const after = (ms: number) => new Date(AT.getTime() + ms);

    expect(UNDO_WINDOW_MS).toBe(24 * 60 * 60 * 1000);
    expect(eventsToRestore('reminder', rows, LINK, after(UNDO_WINDOW_MS - 1))).toEqual([
      'PROPERTY_DATE_REMINDER',
    ]);
    expect(eventsToRestore('reminder', rows, LINK, after(UNDO_WINDOW_MS))).toEqual([]);
    expect(eventsToRestore('reminder', rows, LINK, after(30 * UNDO_WINDOW_MS))).toEqual([]);
  });

  it('never restores an event of the other kind', () => {
    const rows = [{ ...off('PROPERTY_DATE_REMINDER'), history: [by(LINK, false)] }];

    expect(eventsToRestore('digest', rows, LINK, AT)).toEqual([]);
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
