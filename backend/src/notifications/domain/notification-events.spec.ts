// SPEC-008 BR-008-02..05, BR-008-07, BR-008-13, BR-008-24: the event table as data and what is resolved from it.
// Pure (TS-01): no database, no clock.
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PREFERENCE,
  NOTIFICATION_EVENTS,
  eventOf,
  offeredEvents,
  planPreferenceChanges,
  resolvePreferences,
  pausesOf,
  type EventType,
} from './notification-events.js';

const SEARCHER_TYPES: EventType[] = [
  'EMAIL_CONFIRMATION',
  'PASSWORD_RECOVERY',
  'ADVISOR_INVITATION',
  'SAVED_FILTER_NEW_PROPERTIES',
  'FOLLOWED_PROPERTY_CHANGE',
  'PROPERTY_DATE_REMINDER',
];

describe('the event table (BR-008-13)', () => {
  it('BR-008-13: holds exactly the eleven events of the spec, each type once', () => {
    expect(NOTIFICATION_EVENTS.map((event) => event.type)).toEqual([
      'EMAIL_CONFIRMATION',
      'PASSWORD_RECOVERY',
      'ADVISOR_INVITATION',
      'SAVED_FILTER_NEW_PROPERTIES',
      'RADAR_NEW_OPPORTUNITIES',
      'FOLLOWED_PROPERTY_CHANGE',
      'PROPERTY_DATE_REMINDER',
      'JOURNEY_PHASE_ADVANCED',
      'JOURNEY_PHASE_OVERDUE',
      'JOURNEY_DOCUMENT_ADDED',
      'JOURNEY_CLOSED',
    ]);
  });

  it('BR-008-07 / BR-008-08: the three account events are not optional; every other one is', () => {
    const locked = NOTIFICATION_EVENTS.filter((event) => !event.optional).map((e) => e.type);

    expect(locked).toEqual(['EMAIL_CONFIRMATION', 'PASSWORD_RECOVERY', 'ADVISOR_INVITATION']);
    for (const event of NOTIFICATION_EVENTS) {
      expect(event.delivery === 'ACCOUNT').toBe(!event.optional);
    }
  });

  it('BR-008-13: the delivery and phase of each event follow the table', () => {
    const summary = Object.fromEntries(
      NOTIFICATION_EVENTS.map((event) => [event.type, `${event.delivery}/${event.phase}`]),
    );

    expect(summary).toEqual({
      EMAIL_CONFIRMATION: 'ACCOUNT/F1',
      PASSWORD_RECOVERY: 'ACCOUNT/F1',
      ADVISOR_INVITATION: 'ACCOUNT/F1',
      SAVED_FILTER_NEW_PROPERTIES: 'DIGEST/F1',
      RADAR_NEW_OPPORTUNITIES: 'DIGEST/F1',
      FOLLOWED_PROPERTY_CHANGE: 'DIGEST/F1',
      PROPERTY_DATE_REMINDER: 'INDIVIDUAL/F1',
      JOURNEY_PHASE_ADVANCED: 'INDIVIDUAL/F2',
      JOURNEY_PHASE_OVERDUE: 'INDIVIDUAL/F2',
      JOURNEY_DOCUMENT_ADDED: 'INDIVIDUAL/F2',
      JOURNEY_CLOSED: 'INDIVIDUAL/F2',
    });
  });

  it('BR-008-01 / BR-008-03: every event is deliverable by e-mail and by nothing else yet', () => {
    for (const event of NOTIFICATION_EVENTS) expect(event.channels).toEqual(['EMAIL']);
  });

  it('knows its own types', () => {
    expect(eventOf('JOURNEY_CLOSED')?.delivery).toBe('INDIVIDUAL');
    expect(eventOf('NOPE')).toBeUndefined();
  });
});

describe('offeredEvents (BR-008-05)', () => {
  it('BR-008-05: a searcher is offered the three optional events and the three account ones, never Radar or journey events', () => {
    expect(offeredEvents(['searcher']).map((event) => event.type)).toEqual(SEARCHER_TYPES);
  });

  it('BR-008-05: an advisor adds the Radar and the overdue phase; a self-advised investor the Radar', () => {
    const advisor = offeredEvents(['searcher', 'advisor']).map((event) => event.type);
    const selfAdvised = offeredEvents(['searcher', 'self_advised']).map((event) => event.type);

    expect(advisor).toEqual([
      ...SEARCHER_TYPES.slice(0, 4),
      'RADAR_NEW_OPPORTUNITIES',
      ...SEARCHER_TYPES.slice(4),
      'JOURNEY_PHASE_OVERDUE',
    ]);
    expect(selfAdvised).toContain('RADAR_NEW_OPPORTUNITIES');
    expect(selfAdvised).not.toContain('JOURNEY_PHASE_OVERDUE');
  });

  it('BR-008-05: an investor is offered the four journey events', () => {
    const investor = offeredEvents(['searcher', 'investor']).map((event) => event.type);

    expect(investor).toEqual([
      ...SEARCHER_TYPES,
      'JOURNEY_PHASE_ADVANCED',
      'JOURNEY_PHASE_OVERDUE',
      'JOURNEY_DOCUMENT_ADDED',
      'JOURNEY_CLOSED',
    ]);
  });

  it('BR-008-05: several personas list an event once, in table order', () => {
    const all = offeredEvents(['searcher', 'advisor', 'investor', 'self_advised']);

    expect(all).toHaveLength(NOTIFICATION_EVENTS.length);
  });

  it('BR-008-05: no persona at all is offered nothing', () => {
    expect(offeredEvents([])).toEqual([]);
  });
});

describe('resolvePreferences (BR-008-04)', () => {
  const searcherEvents = offeredEvents(['searcher']);

  it('BR-008-04: with nothing stored every event is on, by e-mail', () => {
    expect(DEFAULT_PREFERENCE).toEqual({ channel: 'EMAIL', enabled: true });

    const resolved = resolvePreferences(searcherEvents, []);

    expect(resolved.map((item) => item.channels)).toEqual(
      searcherEvents.map(() => [{ channel: 'EMAIL', enabled: true }]),
    );
  });

  it('BR-008-07: an account event is locked and always on, whatever was stored', () => {
    const resolved = resolvePreferences(searcherEvents, [
      { eventType: 'PASSWORD_RECOVERY', channel: 'EMAIL', enabled: false },
    ]);

    const recovery = resolved.find((item) => item.eventType === 'PASSWORD_RECOVERY');
    expect(recovery).toEqual({
      eventType: 'PASSWORD_RECOVERY',
      delivery: 'ACCOUNT',
      optional: false,
      locked: true,
      channels: [{ channel: 'EMAIL', enabled: true }],
    });
  });

  it('BR-008-02: a stored change turns one event off and leaves the others on', () => {
    const resolved = resolvePreferences(searcherEvents, [
      { eventType: 'PROPERTY_DATE_REMINDER', channel: 'EMAIL', enabled: false },
    ]);

    const byType = Object.fromEntries(
      resolved.map((item) => [item.eventType, item.channels[0]?.enabled]),
    );
    expect(byType['PROPERTY_DATE_REMINDER']).toBe(false);
    expect(byType['SAVED_FILTER_NEW_PROPERTIES']).toBe(true);
    expect(resolved.find((item) => item.eventType === 'PROPERTY_DATE_REMINDER')).toMatchObject({
      delivery: 'INDIVIDUAL',
      optional: true,
      locked: false,
    });
  });

  it('ignores a stored row of another event type, of a channel the event lacks or of an event not offered', () => {
    const resolved = resolvePreferences(searcherEvents, [
      { eventType: 'RADAR_NEW_OPPORTUNITIES', channel: 'EMAIL', enabled: false },
      { eventType: 'PROPERTY_DATE_REMINDER', channel: 'WHATSAPP', enabled: false },
      { eventType: 'RETIRED_EVENT', channel: 'EMAIL', enabled: false },
    ]);

    expect(resolved.every((item) => item.channels.every((channel) => channel.enabled))).toBe(true);
  });
});

describe('planPreferenceChanges (BR-008-03, BR-008-05, BR-008-07)', () => {
  const searcher = ['searcher'] as const;

  it('accepts changes to optional events offered to the account, and collapses a repeat to the last', () => {
    const plan = planPreferenceChanges(searcher, [
      { eventType: 'PROPERTY_DATE_REMINDER', channel: 'EMAIL', enabled: false },
      { eventType: 'FOLLOWED_PROPERTY_CHANGE', channel: 'EMAIL', enabled: false },
      { eventType: 'PROPERTY_DATE_REMINDER', channel: 'EMAIL', enabled: true },
    ]);

    expect(plan).toEqual({
      ok: true,
      changes: [
        { eventType: 'PROPERTY_DATE_REMINDER', channel: 'EMAIL', enabled: true },
        { eventType: 'FOLLOWED_PROPERTY_CHANGE', channel: 'EMAIL', enabled: false },
      ],
    });
  });

  it('accepts an empty list: nothing to change', () => {
    expect(planPreferenceChanges(searcher, [])).toEqual({ ok: true, changes: [] });
  });

  it('refuses an unknown event type', () => {
    expect(
      planPreferenceChanges(searcher, [{ eventType: 'NOPE', channel: 'EMAIL', enabled: false }]),
    ).toEqual({ ok: false, reason: 'UNKNOWN_EVENT_TYPE', eventType: 'NOPE' });
  });

  it('BR-008-05: refuses an event type that cannot reach the account’s personas', () => {
    expect(
      planPreferenceChanges(searcher, [
        { eventType: 'RADAR_NEW_OPPORTUNITIES', channel: 'EMAIL', enabled: false },
      ]),
    ).toEqual({ ok: false, reason: 'EVENT_NOT_OFFERED', eventType: 'RADAR_NEW_OPPORTUNITIES' });
  });

  it('BR-008-07: refuses an account event, which cannot be turned off', () => {
    expect(
      planPreferenceChanges(searcher, [
        { eventType: 'EMAIL_CONFIRMATION', channel: 'EMAIL', enabled: false },
      ]),
    ).toEqual({ ok: false, reason: 'EVENT_LOCKED', eventType: 'EMAIL_CONFIRMATION' });
  });

  it('BR-008-03: refuses WhatsApp, which is reserved until SPEC-025, and any other channel', () => {
    for (const channel of ['WHATSAPP', 'SMS']) {
      expect(
        planPreferenceChanges(searcher, [
          { eventType: 'PROPERTY_DATE_REMINDER', channel, enabled: true },
        ]),
      ).toEqual({
        ok: false,
        reason: 'CHANNEL_NOT_AVAILABLE',
        eventType: 'PROPERTY_DATE_REMINDER',
      });
    }
  });

  it('is all-or-nothing: one refused change refuses the whole list', () => {
    const plan = planPreferenceChanges(searcher, [
      { eventType: 'PROPERTY_DATE_REMINDER', channel: 'EMAIL', enabled: false },
      { eventType: 'NOPE', channel: 'EMAIL', enabled: false },
    ]);

    expect(plan).toMatchObject({ ok: false, reason: 'UNKNOWN_EVENT_TYPE' });
  });
});

describe('pausesOf (BR-008-24)', () => {
  const at = (hour: number) => new Date(Date.UTC(2099, 0, 16, hour));
  const kind = eventOf('SAVED_FILTER_NEW_PROPERTIES');
  if (!kind) throw new Error('no such event');
  const row = (history?: { enabled: boolean; at: Date }[], extra = {}) => ({
    eventType: 'SAVED_FILTER_NEW_PROPERTIES',
    channel: 'EMAIL',
    enabled: true,
    ...(history ? { history } : {}),
    ...extra,
  });
  const HISTORY = [
    { enabled: false, at: at(1) },
    { enabled: true, at: at(2) },
    { enabled: false, at: at(3) },
    { enabled: true, at: at(4) },
  ];

  const PAUSES = [
    { from: at(1), to: at(2) },
    { from: at(3), to: at(4) },
  ];

  it('is every time it was off and on again, oldest first, whatever the order of the entries', () => {
    expect(pausesOf(kind, 'EMAIL', [row(HISTORY)])).toEqual(PAUSES);
    expect(pausesOf(kind, 'EMAIL', [row([...HISTORY].reverse())])).toEqual(PAUSES);
  });

  it('leaves out one that has not ended', () => {
    expect(pausesOf(kind, 'EMAIL', [row(HISTORY.slice(0, 3))])).toEqual(PAUSES.slice(0, 1));
  });

  it('has no beginning when its "off" is no longer kept', () => {
    expect(pausesOf(kind, 'EMAIL', [row(HISTORY.slice(1))])).toEqual([
      { from: new Date(0), to: at(2) },
      PAUSES[1],
    ]);
  });

  it.each([
    ['nothing stored', []],
    ['a row older than the record of changes', [row()]],
    ['turned off and never on again', [row(HISTORY.slice(0, 1))]],
    ['another kind', [row(HISTORY, { eventType: 'FOLLOWED_PROPERTY_CHANGE' })]],
    ['another channel', [row(HISTORY, { channel: 'WHATSAPP' })]],
  ])('is empty with %s', (_what, stored) => {
    expect(pausesOf(kind, 'EMAIL', stored)).toEqual([]);
  });
});
