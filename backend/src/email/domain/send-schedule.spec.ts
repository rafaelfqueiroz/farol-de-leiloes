import { describe, expect, it } from 'vitest';
import { scheduleStep, sendIntervalMs } from './send-schedule.js';

const waiting = (name: string, priority: number, deadlineMs = 10_000) => ({
  name,
  priority,
  deadlineMs,
});

describe('sendIntervalMs', () => {
  it('spaces sends so that no second holds more than the rate (rounded up)', () => {
    expect(sendIntervalMs(1)).toBe(1000);
    expect(sendIntervalMs(14)).toBe(72);
    expect(sendIntervalMs(1000)).toBe(1);
  });
});

describe('scheduleStep', () => {
  it('grants at once when the slot is free and books the next one an interval later', () => {
    const step = scheduleStep([waiting('a', 1)], 5_000, 0, 100);

    expect(step.granted?.name).toBe('a');
    expect(step.expired).toEqual([]);
    expect(step.waiting).toEqual([]);
    expect(step.nextSlotMs).toBe(5_100);
    expect(step.sleepMs).toBeUndefined();
  });

  it('grants the lowest priority number first, then in order of arrival', () => {
    const queue = [waiting('batch', 2), waiting('first', 0), waiting('second', 0)];

    const step = scheduleStep(queue, 1_000, 1_000, 100);

    expect(step.granted?.name).toBe('first');
    expect(step.waiting.map((entry) => entry.name)).toEqual(['batch', 'second']);
  });

  it('asks to sleep until the next slot when it is not free yet', () => {
    const step = scheduleStep([waiting('a', 1)], 1_000, 1_040, 100);

    expect(step.granted).toBeUndefined();
    expect(step.sleepMs).toBe(40);
    expect(step.waiting.map((entry) => entry.name)).toEqual(['a']);
    expect(step.nextSlotMs).toBe(1_040);
  });

  it('expires whoever cannot be served before their deadline, and keeps a deadline on the slot', () => {
    const queue = [waiting('late', 0, 1_099), waiting('on-time', 1, 1_100)];

    const step = scheduleStep(queue, 1_000, 1_100, 100);

    expect(step.expired.map((entry) => entry.name)).toEqual(['late']);
    expect(step.waiting.map((entry) => entry.name)).toEqual(['on-time']);
    expect(step.sleepMs).toBe(100);
  });

  it('expires an entry whose deadline has passed even with a free slot', () => {
    const step = scheduleStep([waiting('gone', 0, 999)], 1_000, 0, 100);

    expect(step.granted).toBeUndefined();
    expect(step.expired.map((entry) => entry.name)).toEqual(['gone']);
    expect(step.waiting).toEqual([]);
    expect(step.sleepMs).toBeUndefined();
  });

  it('never waits more than one interval when the clock went back', () => {
    const step = scheduleStep([waiting('a', 1)], 1_000, 90_000, 100);

    expect(step.nextSlotMs).toBe(1_100);
    expect(step.sleepMs).toBe(100);
  });

  it('does nothing with an empty queue', () => {
    expect(scheduleStep([], 1_000, 500, 100)).toEqual({
      expired: [],
      waiting: [],
      nextSlotMs: 500,
    });
  });
});
