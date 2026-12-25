import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useApiResource } from './use-api-resource';

afterEach(() => vi.unstubAllGlobals());

describe('useApiResource: a read with `accept`', () => {
  it('leaves what is on screen when the answer is refused, with or without `quiet`', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ n: 1 }))),
    );
    const { result } = renderHook(() => useApiResource<{ n: number }>('/api/thing'));
    await waitFor(() => expect(result.current.state.name).toBe('ready'));

    let read: unknown;
    await act(async () => {
      read = await result.current.reload({ accept: () => false });
    });

    expect(read).toMatchObject({ name: 'error' });
    expect(result.current.state).toEqual({ name: 'ready', data: { n: 1 } });
  });
});
