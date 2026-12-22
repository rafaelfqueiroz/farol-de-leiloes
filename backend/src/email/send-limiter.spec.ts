// SPEC-008 (#8): the process-wide send-rate limiter, on a fake clock: nothing really waits.
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../test/fakes/fake-clock.js';
import { InstantSleeper } from '../../test/fakes/instant-sleeper.js';
import { SendLimiter } from './send-limiter.js';

function build(maxPerSecond: number | undefined) {
  const clock = new FakeClock();
  const sleeper = new InstantSleeper(clock);
  const limiter = new SendLimiter(clock, sleeper, maxPerSecond);
  const start = clock.now().getTime();
  const elapsed = () => clock.now().getTime() - start;
  const order: string[] = [];
  const send = async (name: string, priority: number, waitMs = 5_000) => {
    const allowed = await limiter.acquire(priority, clock.now().getTime() + waitMs);
    order.push(`${name}@${elapsed()}${allowed ? '' : ' refused'}`);
    return allowed;
  };
  return { send, sleeper, order, clock };
}

describe('SendLimiter', () => {
  it('lets every send through at once when no rate is set', async () => {
    const { send, sleeper, order } = build(undefined);

    await Promise.all([send('a', 2), send('b', 2), send('c', 2)]);

    expect(order).toEqual(['a@0', 'b@0', 'c@0']);
    expect(sleeper.sleeps).toEqual([]);
  });

  it('spaces the sends of the whole process to the rate', async () => {
    const { send, order } = build(2);

    await Promise.all([send('a', 1), send('b', 1), send('c', 1)]);

    expect(order).toEqual(['a@0', 'b@500', 'c@1000']);
  });

  it('serves account e-mails before the others and batch ones last', async () => {
    const { send, order } = build(1);

    await Promise.all([
      send('reminder-1', 2),
      send('reminder-2', 2),
      send('support', 1),
      send('account', 0),
    ]);

    expect(order).toEqual(['reminder-1@0', 'account@1000', 'support@2000', 'reminder-2@3000']);
  });

  it('refuses a send that cannot go out within its wait, without holding it any longer', async () => {
    const { send, order, sleeper } = build(1);

    const results = await Promise.all([send('a', 1), send('b', 1, 1_500), send('c', 1, 1_500)]);

    expect(results).toEqual([true, true, false]);
    expect(order).toEqual(['a@0', 'b@1000', 'c@1000 refused']);
    expect(sleeper.sleeps).toEqual([1_000]);
  });

  it('serves again after the queue drained, still spaced from the last send', async () => {
    const { send, order, clock } = build(1);
    await send('a', 1);

    clock.advance(400);
    await send('b', 1);
    clock.advance(5_000);
    await send('c', 1);

    expect(order).toEqual(['a@0', 'b@1000', 'c@6000']);
  });
});
