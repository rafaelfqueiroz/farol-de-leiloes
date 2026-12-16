import { render } from '@testing-library/react';
import { useLayoutEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useReloadOnUserChange } from './use-reload-on-user-change';

// #42, SC-02: what a provider does in `clear` (bumping its account generation) must be done by the
// time an answer still in flight can be handled, so that the answer is seen as the previous
// account's.
const env = vi.hoisted(() => ({
  userId: 'a' as string | null,
  rerender: () => {},
}));

vi.mock('./AuthContext', () => ({
  useAuth: () => ({ user: env.userId === null ? null : { _id: env.userId }, loading: false }),
}));

const reactEnv = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let actEnvironment: boolean | undefined;

beforeEach(() => {
  env.userId = 'a';
  actEnvironment = reactEnv.IS_REACT_ACT_ENVIRONMENT;
});

afterEach(() => {
  reactEnv.IS_REACT_ACT_ENVIRONMENT = actEnvironment;
});

describe('useReloadOnUserChange', () => {
  it.each([
    ['another account takes over', 'b'],
    ['the account signs out', null],
  ])('has cleared before the first microtask queued by the commit when %s', async (_name, next) => {
    let generation = 0;
    const clear = () => {
      generation += 1;
    };
    const load = () => {};
    let answered: (generationSeen: number) => void = () => {};
    const answer = new Promise<number>((resolve) => {
      answered = resolve;
    });

    function Account() {
      const [, setRenders] = useState(0);
      env.rerender = () => setRenders((n) => n + 1);
      useReloadOnUserChange(load, clear);
      // an answer that is handled right after the commit that shows the next account
      useLayoutEffect(() => {
        if (env.userId === next) queueMicrotask(() => answered(generation));
      });
      return null;
    }
    render(<Account />);

    // outside act(), which would flush every effect at once: React commits and schedules as it
    // does in the browser for an update that comes from the network
    reactEnv.IS_REACT_ACT_ENVIRONMENT = false;
    env.userId = next;
    env.rerender();

    expect(await answer).toBe(1);
  });
});
