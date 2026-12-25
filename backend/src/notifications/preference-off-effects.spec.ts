// SPEC-008: what turning an event off ends, registered by the module that owns it (AR-09).
import { describe, expect, it, vi } from 'vitest';
import { anAccessContext } from '../../test/fakes/fake-access-sources.js';
import { PreferenceOffEffects } from './preference-off-effects.js';

const ctx = await anAccessContext('64b7f0000000000000000001');
const SESSION = {} as never;

describe('PreferenceOffEffects', () => {
  it('runs only the effects of the events turned off, on the given session, and adds what they ended', async () => {
    const effects = new PreferenceOffEffects();
    const reminders = { eventType: 'PROPERTY_DATE_REMINDER' as const, run: vi.fn() };
    const other = { eventType: 'FOLLOWED_PROPERTY_CHANGE' as const, run: vi.fn() };
    reminders.run.mockResolvedValue(2);
    effects.register(reminders);
    effects.register(other);

    await expect(effects.run(['PROPERTY_DATE_REMINDER'], ctx, SESSION)).resolves.toBe(2);

    expect(reminders.run).toHaveBeenCalledWith(ctx, SESSION);
    expect(other.run).not.toHaveBeenCalled();
  });

  it('ends nothing when no module registered an effect for the event', async () => {
    await expect(
      new PreferenceOffEffects().run(['PROPERTY_DATE_REMINDER'], ctx, SESSION),
    ).resolves.toBe(0);
  });
});
