// SPEC-011 BR-011-39 / BR-002-25: a support view of an account neither asks, cancels, dismisses,
// accepts nor declines for it (hand-written fakes, TS-03). The rest of the service runs against MongoDB
// in test/integration/office-ownership-*.spec.ts.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { accessContextFactory, anAccessContext } from '../../test/fakes/fake-access-sources.js';
import { FakeClock } from '../../test/fakes/fake-clock.js';
import type { AccessContext } from '../access/access-context.js';
import { DomainError } from '../common/errors/domain-error.js';
import { OfficeOwnershipService, PLAN_WAIT_MS } from './office-ownership.service.js';

type Deps = ConstructorParameters<typeof OfficeOwnershipService>;

const OFFICE = '64b7f0000000000000000b01';
const ACCOUNT = '64b7f0000000000000000a01';
const COLLEAGUE = '64b7f0000000000000000c02';

/** Nothing behind it: a call that goes past the check fails with another error. */
const service = new OfficeOwnershipService(
  {} as Deps[0],
  {} as Deps[1],
  {} as Deps[2],
  {} as Deps[3],
  {} as Deps[4],
  {} as Deps[5],
  new FakeClock(),
);

const supportViewOf = async (role: 'owner' | 'member'): Promise<AccessContext> =>
  accessContextFactory().supportGrantView(
    await anAccessContext(ACCOUNT, { memberships: [{ officeId: OFFICE, role }] }),
  );

describe('OfficeOwnershipService, for the support view of an account (BR-002-25)', () => {
  it.each([
    ['asks', 'owner', (view: AccessContext) => service.request(view, COLLEAGUE)],
    ['cancels', 'owner', (view: AccessContext) => service.cancel(view)],
    ['dismisses', 'owner', (view: AccessContext) => service.dismiss(view)],
    ['accepts', 'member', (view: AccessContext) => service.accept(view)],
    ['declines', 'member', (view: AccessContext) => service.decline(view)],
  ] as const)('nobody %s for the %s', async (_label, role, act) => {
    await expect(act(await supportViewOf(role))).rejects.toEqual(new DomainError('FORBIDDEN'));
  });
});

describe('accepting, once the change is stored (SPEC-012 BR-012-31)', () => {
  afterEach(() => vi.useRealTimers());

  /** The transaction commits, and `settle` answers for the plan. */
  const accepting = async (settle: (officeId: string) => Promise<boolean>) => {
    const accept = new OfficeOwnershipService(
      {} as Deps[0],
      {} as Deps[1],
      { settle } as unknown as Deps[2],
      {} as Deps[3],
      {} as Deps[4],
      { transaction: () => Promise.resolve() } as unknown as Deps[5],
      new FakeClock(),
    );
    return accept.accept(
      await anAccessContext(COLLEAGUE, { memberships: [{ officeId: OFFICE, role: 'member' }] }),
    );
  };

  it('tells the plan side of the office, and is done also when that is not finished', async () => {
    const told: string[] = [];

    await accepting((officeId) => Promise.resolve(told.push(officeId) === 0));

    expect(told).toEqual([OFFICE]);
  });

  it('a payment provider that does not answer holds the person for 10 seconds, no more', async () => {
    vi.useFakeTimers();
    let answered = false;
    const accepted = accepting(() => new Promise(() => undefined)).then(() => (answered = true));

    await vi.advanceTimersByTimeAsync(PLAN_WAIT_MS - 1);
    expect(answered).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    await accepted;
    expect(PLAN_WAIT_MS).toBe(10_000);
  });
});
