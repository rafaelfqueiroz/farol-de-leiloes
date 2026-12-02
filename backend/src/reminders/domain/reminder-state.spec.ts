// SPEC-007 BR-007-17 / AR-28: the state and the legacy status the previous release reads.
import { describe, expect, it } from 'vitest';
import { legacyStatusOf, ReminderState, ReminderStatus, stateOfStored } from './reminder-state.js';

describe('legacyStatusOf', () => {
  it.each([
    [ReminderState.SCHEDULED, ReminderStatus.PENDING],
    [ReminderState.SENDING, ReminderStatus.PENDING],
    [ReminderState.SENT, ReminderStatus.SENT],
    [ReminderState.FAILED, ReminderStatus.CANCELLED],
    [ReminderState.CANCELLED, ReminderStatus.CANCELLED],
  ])('AR-28: %s is written as the legacy %s', (state, status) => {
    expect(legacyStatusOf(state)).toBe(status);
  });
});

describe('stateOfStored', () => {
  it('the stored state is the state', () => {
    expect(stateOfStored({ state: ReminderState.FAILED, status: ReminderStatus.CANCELLED })).toBe(
      ReminderState.FAILED,
    );
  });

  it.each([
    [ReminderStatus.PENDING, ReminderState.SCHEDULED],
    [ReminderStatus.SENT, ReminderState.SENT],
    [ReminderStatus.CANCELLED, ReminderState.CANCELLED],
  ])('a row without a state (the previous release) is read from its status %s', (status, state) => {
    expect(stateOfStored({ status })).toBe(state);
    expect(stateOfStored({ state: null, status })).toBe(state);
  });

  it.each([
    [ReminderState.SCHEDULED, ReminderStatus.SENT, ReminderState.SENT],
    [ReminderState.SCHEDULED, ReminderStatus.CANCELLED, ReminderState.CANCELLED],
    [ReminderState.SENT, ReminderStatus.PENDING, ReminderState.SCHEDULED],
  ])(
    'AR-28: a state %s with the legacy status %s (written by the previous release) reads as %s',
    (state, status, expected) => {
      expect(stateOfStored({ state, status })).toBe(expected);
    },
  );

  it('AR-28: SENDING and FAILED agree with their legacy status and keep their state', () => {
    expect(stateOfStored({ state: ReminderState.SENDING, status: ReminderStatus.PENDING })).toBe(
      ReminderState.SENDING,
    );
    expect(stateOfStored({ state: ReminderState.FAILED, status: ReminderStatus.CANCELLED })).toBe(
      ReminderState.FAILED,
    );
  });
});
