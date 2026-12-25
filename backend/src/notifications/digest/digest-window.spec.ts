// SPEC-008 (#8), AR-35: what one tick's accounts share is read once, and only when asked for; the
// forgotten properties are asked for each account's codes. Fakes only (TS-03).
import { describe, expect, it, vi } from 'vitest';
import { forgottenBefore } from '../domain/digest-memory.js';
import {
  DIGEST_SHARED_CHANGES_LIMIT,
  DigestWindow,
  type DigestWindowReads,
} from './digest-window.js';

const at = (hour: number) => new Date(Date.UTC(2099, 0, 16, hour));
const entry = (propertyCode: string, createdAt: Date) => ({ propertyCode, createdAt });
const SHARED = [entry('A', at(2)), entry('A', at(5)), entry('B', at(5))];
const OWN = [entry('A', at(1))];

function build(after: Date | null = at(1), shared: unknown = SHARED) {
  const changes = {
    findAllBetweenByJob: vi.fn().mockResolvedValue(shared),
    findForCodesByJob: vi.fn().mockResolvedValue(OWN),
  };
  const auctions = { findCodesGoneSinceByJob: vi.fn().mockResolvedValue(['G']) };
  const primedUpTo = vi.fn().mockResolvedValue(at(0));
  const reads = { changes, auctions, primedUpTo } as unknown as DigestWindowReads;
  return { window: new DigestWindow(reads, after, at(9)), changes, auctions, primedUpTo };
}

describe('DigestWindow', () => {
  it('reads nothing for an account with no code', async () => {
    const { window, changes } = build();

    await expect(window.entries([], at(2))).resolves.toEqual([]);

    expect(changes.findAllBetweenByJob).not.toHaveBeenCalled();
    expect(changes.findForCodesByJob).not.toHaveBeenCalled();
  });

  it('reads the usual window once and gives each account its codes, after its own start', async () => {
    const { window, changes } = build();

    await expect(window.entries(['A'], at(1))).resolves.toEqual([SHARED[0], SHARED[1]]);
    await expect(window.entries(['A', 'B', 'C'], at(2))).resolves.toEqual([SHARED[1], SHARED[2]]);

    expect(changes.findAllBetweenByJob).toHaveBeenCalledExactlyOnceWith(
      at(1),
      at(9),
      DIGEST_SHARED_CHANGES_LIMIT,
    );
  });

  it.each([
    ['there is no previous run', build(null)],
    ['the account’s window starts earlier', build(at(3))],
    ['the window holds too many entries', build(at(1), null)],
  ])('reads by the account’s codes when %s', async (_case, { window, changes }) => {
    await expect(window.entries(['A'], at(2))).resolves.toEqual(OWN);

    expect(changes.findForCodesByJob).toHaveBeenCalledWith(['A'], at(2), at(9));
  });

  it('BR-008-17: reads what was recorded after the run’s instant by the codes given, with no end', async () => {
    const { window, changes } = build();

    await expect(window.entriesAfter([])).resolves.toEqual([]);
    await expect(window.entriesAfter(['A'])).resolves.toEqual(OWN);

    expect(changes.findForCodesByJob).toHaveBeenCalledExactlyOnceWith(
      ['A'],
      at(9),
      new Date(8_640_000_000_000_000),
    );
  });

  it('BR-008-17: asks which of the codes given are forgotten as of the run’s instant', async () => {
    const { window, auctions } = build();

    await expect(window.forgottenAmong(['G', 'A'])).resolves.toEqual(new Set(['G']));

    expect(auctions.findCodesGoneSinceByJob).toHaveBeenCalledExactlyOnceWith(
      forgottenBefore(at(9)),
      ['G', 'A'],
    );
  });

  it('reads the first run’s start once', async () => {
    const { window, primedUpTo } = build();

    await window.primedUpTo();
    await expect(window.primedUpTo()).resolves.toEqual(at(0));

    expect(primedUpTo).toHaveBeenCalledTimes(1);
  });

  it('makes a failed read again for the next account', async () => {
    const { window, primedUpTo } = build();
    primedUpTo.mockRejectedValueOnce(new Error('down'));

    await expect(window.primedUpTo()).rejects.toThrow('down');
    await expect(window.primedUpTo()).resolves.toEqual(at(0));
  });
});
