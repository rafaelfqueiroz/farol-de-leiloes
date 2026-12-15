// SPEC-008 / SPEC-010 BR-010-08, BR-010-15, SC-27: what the saved filters hold about an account's
// alerts, for the export and the purge. The repositories are stubbed (TS-04); the registry meta-test
// (test/isolation/personal-data-registry.isolation.spec.ts) proves the model is covered.
import { describe, expect, it, vi } from 'vitest';
import { Types } from 'mongoose';
import { PersonalDataRegistry } from '../privacy/registry/personal-data-registry.js';
import { SavedFiltersPersonalData } from './saved-filters.personal-data.js';
import { SavedFilterAlertsPersonalData } from './saved-filter-alerts.personal-data.js';
import { anAccessContext } from '../../test/fakes/fake-access-sources.js';

const ID = '64b7f0000000000000000001';
const ctx = await anAccessContext(ID);
const AT = new Date('2026-03-10T12:00:00.000Z');

describe('the alert switch in the saved filters export (BR-008-14, BR-010-08)', () => {
  it('exports alertsEnabled and alertsEnabledAt of every filter; a filter from before SPEC-008 reads as off', async () => {
    const repo = {
      findAllForExport: vi.fn().mockResolvedValue({
        items: [
          { name: 'Ligado', createdAt: AT, filters: {}, alertsEnabled: true, alertsEnabledAt: AT },
          { name: 'Antigo', createdAt: AT, filters: {} },
        ],
        total: 2,
      }),
    };
    const provider = new SavedFiltersPersonalData(new PersonalDataRegistry(), repo as never);

    const { items } = (await provider.collect(ctx)) as { items: Record<string, unknown>[] };

    expect(items[0]).toMatchObject({ alertsEnabled: true, alertsEnabledAt: AT });
    expect(items[1]).toMatchObject({ alertsEnabled: false, alertsEnabledAt: null });
  });
});

describe('the alert baselines provider (SC-27)', () => {
  function build(repo: object) {
    const registry = new PersonalDataRegistry();
    return { provider: new SavedFilterAlertsPersonalData(registry, repo as never), registry };
  }

  it('registers itself and covers the baseline model, which it also purges', () => {
    const { provider, registry } = build({});

    expect(provider.name).toBe('savedFilterAlerts');
    expect(provider.models).toEqual(['SavedFilterAlertEntity']);
    expect(registry.providers()).toContain(provider);
  });

  it('exports when the baseline was taken and HOW MANY codes are known, never the codes', async () => {
    const savedFilterId = new Types.ObjectId('64b7f00000000000000000aa');
    const repo = {
      findAllForExport: vi.fn().mockResolvedValue({
        items: [{ savedFilterId, baselineAt: AT, knownCodesCount: 120 }],
        total: 1,
      }),
    };
    const { provider } = build(repo);

    const exported = await provider.collect(ctx, { limit: 5 });

    // The codes are public Caixa property numbers the account can see in the search; a list of tens
    // of thousands of them would make the export (and the "my data" view) huge without telling the
    // person anything about themselves, so the export holds the number (BR-010-08: what is held).
    expect(exported).toEqual({
      items: [{ savedFilterId: '64b7f00000000000000000aa', baselineAt: AT, knownCodes: 120 }],
    });
    expect(repo.findAllForExport).toHaveBeenCalledWith(ctx, 5);
    expect(JSON.stringify(exported)).not.toContain('codes":[');
  });

  it('purges the account’s baselines by job and says how many (BR-010-15)', async () => {
    const repo = { purgeAccountByJob: vi.fn().mockResolvedValue(3) };
    const { provider } = build(repo);

    await expect(provider.purge(ID)).resolves.toEqual({ deleted: 3 });
    expect(repo.purgeAccountByJob).toHaveBeenCalledWith(ID);
  });
});
