import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { settledWithin } from './settled-within.js';

describe('settledWithin', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('answers what the work answers, and leaves no timer behind', async () => {
    await expect(settledWithin(Promise.resolve(true), 1000, false)).resolves.toBe(true);
    await expect(settledWithin(Promise.reject(new Error('x')), 1000, false)).rejects.toThrow('x');

    expect(vi.getTimerCount()).toBe(0);
  });

  it('after the time it answers the other value, and the work goes on', async () => {
    let done = false;
    const work = new Promise<boolean>((resolve) => {
      setTimeout(() => {
        done = true;
        resolve(true);
      }, 5000);
    });
    const answer = settledWithin(work, 1000, 'late');

    await vi.advanceTimersByTimeAsync(1000);
    await expect(answer).resolves.toBe('late');
    expect(done).toBe(false);

    await vi.advanceTimersByTimeAsync(4000);
    expect(done).toBe(true);
  });
});
