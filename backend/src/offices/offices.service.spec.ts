// SPEC-011 BR-011-12: what `view` answers when the membership or the office went away after the
// request's context was built, and BR-002-25: a support view changes nothing (hand-written fakes,
// TS-03). The rest of the service runs against MongoDB in test/integration/offices-*.spec.ts.
import { describe, expect, it } from 'vitest';
import { accessContextFactory, anAccessContext } from '../../test/fakes/fake-access-sources.js';
import type { StoredMembership } from '../access/relationships/office-memberships.store.js';
import { DomainError } from '../common/errors/domain-error.js';
import type { OfficeRecord } from './offices.repository.js';
import { OfficesService } from './offices.service.js';

type Deps = ConstructorParameters<typeof OfficesService>;

const OFFICE = '64b7f0000000000000000b01';
const ACCOUNT = '64b7f0000000000000000a01';
const JAN = new Date('2099-01-10T12:00:00.000Z');
const OWN: StoredMembership = {
  id: '64b7f0000000000000000c01',
  officeId: OFFICE,
  accountId: ACCOUNT,
  role: 'member',
  code: 'c0de',
  active: true,
  periods: [{ joinedAt: JAN, endedAt: null, endedBy: null, endedHow: null }],
  since: JAN,
};

/** What the database holds by the time the service reads it. */
function serviceOver(office: Partial<OfficeRecord> | null, members: StoredMembership[]) {
  return new OfficesService(
    { findById: () => Promise.resolve(office) } as unknown as Deps[0],
    { activeMembers: () => Promise.resolve(members) } as unknown as Deps[1],
    { memberFactsOf: () => Promise.resolve(new Map()) } as unknown as Deps[2],
    {} as Deps[3],
    {} as Deps[4],
  );
}

describe('OfficesService.view, when the office is gone since the context was built', () => {
  const asMember = () =>
    anAccessContext(ACCOUNT, { memberships: [{ officeId: OFFICE, role: 'member' }] });

  it('BR-011-12: a membership that has just ended is FORBIDDEN, as on the next request', async () => {
    const service = serviceOver({ name: 'Azul Assessoria' }, []);

    await expect(service.view(await asMember())).rejects.toEqual(new DomainError('FORBIDDEN'));
  });

  it('an office that is no longer there is FORBIDDEN too', async () => {
    const service = serviceOver(null, [OWN]);

    await expect(service.view(await asMember())).rejects.toEqual(new DomainError('FORBIDDEN'));
  });
});

describe('OfficesService, for the support view of an account (BR-002-25)', () => {
  it.each(['owner', 'member'] as const)('nobody leaves for the %s', async (role) => {
    const service = serviceOver({ name: 'Azul Assessoria' }, [{ ...OWN, role }]);
    const ctx = await anAccessContext(ACCOUNT, { memberships: [{ officeId: OFFICE, role }] });
    const view = accessContextFactory().supportGrantView(ctx);

    await expect(service.leave(view)).rejects.toEqual(new DomainError('FORBIDDEN'));
  });
});
