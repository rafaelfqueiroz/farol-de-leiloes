// SPEC-011 BR-011-39, SPEC-012 BR-012-31: an office does not change owner with nobody to answer for the plan.
import { describe, expect, it } from 'vitest';
import type { OfficeOwnerChangeListener } from './contracts/office-owner-change.listener.js';
import { OfficeOwnerChangeRegistry } from './office-owner-change.registry.js';

const LISTENER: OfficeOwnerChangeListener = {
  outlook: () =>
    Promise.resolve({ plan: 'none', paidUntil: null, openCheckout: false, releaseOwed: false }),
  ownerChanging: () => Promise.resolve(),
  ownerChanged: () => Promise.resolve(true),
};

describe('OfficeOwnerChangeRegistry', () => {
  it('answers the one that registered', () => {
    const registry = new OfficeOwnerChangeRegistry();
    registry.register(LISTENER);

    expect(registry.listener()).toBe(LISTENER);
  });

  it('fails with none, so the transaction of the change aborts', () => {
    expect(() => new OfficeOwnerChangeRegistry().listener()).toThrow('BR-012-31');
  });

  it('refuses a second one', () => {
    const registry = new OfficeOwnerChangeRegistry();
    registry.register(LISTENER);

    expect(() => registry.register({ ...LISTENER })).toThrow('one listener');
  });
});
