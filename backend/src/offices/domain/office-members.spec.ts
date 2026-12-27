// SPEC-011 BR-011-05, BR-011-14: what each member sees of the others (hand-written expectations, TS-04).
import { describe, expect, it } from 'vitest';
import {
  type CurrentMember,
  type MemberAccount,
  whyClosureWaits,
  membersSeenBy,
  ownerNameOf,
  whyOwnerStays,
} from './office-members.js';

const JAN = new Date('2099-01-10T12:00:00.000Z');
const FEB = new Date('2099-02-10T12:00:00.000Z');

const member = (id: string, overrides: Partial<CurrentMember> = {}): CurrentMember => ({
  id,
  accountId: `account-${id}`,
  role: 'member',
  since: FEB,
  ...overrides,
});
const account = (name: string, status = 'active'): MemberAccount => ({
  name,
  email: `${name.toLowerCase()}@example.test`,
  status,
});

const OWNER = member('o', { role: 'owner' });
const ANA = member('a');
const ACCOUNTS = new Map([
  ['account-o', account('Olga')],
  ['account-a', account('Ana')],
  ['account-b', account('Bia', 'deactivated')],
  ['account-c', account('Caio', 'closed')],
]);

describe('membersSeenBy (BR-011-14)', () => {
  const seenByOwner = (members: CurrentMember[]) =>
    membersSeenBy({ accountId: 'account-o', role: 'owner' }, members, ACCOUNTS);
  const seenByAna = (members: CurrentMember[]) =>
    membersSeenBy({ accountId: 'account-a', role: 'member' }, members, ACCOUNTS);

  it('names each one by the membership id, with name, e-mail, role and since when', () => {
    expect(seenByAna([OWNER, ANA])).toEqual([
      {
        id: 'o',
        name: 'Olga',
        email: 'olga@example.test',
        role: 'owner',
        since: FEB,
        isCaller: false,
      },
      {
        id: 'a',
        name: 'Ana',
        email: 'ana@example.test',
        role: 'member',
        since: FEB,
        isCaller: true,
      },
    ]);
  });

  it('only the owner is told that an account is deactivated; for a member the field is absent', () => {
    const members = [OWNER, ANA, member('b')];

    expect(seenByOwner(members).map((seen) => [seen.id, seen.accountDeactivated])).toEqual([
      ['o', false],
      ['a', false],
      ['b', true],
    ]);
    expect(seenByAna(members)).toHaveLength(3);
    for (const seen of seenByAna(members)) expect(seen).not.toHaveProperty('accountDeactivated');
  });

  it('never lists a closed account, an erased one, or a row with no account', () => {
    const members = [OWNER, member('c'), member('gone'), member('x', { accountId: null })];

    expect(seenByOwner(members).map(({ id }) => id)).toEqual(['o']);
    expect(seenByAna(members).map(({ id }) => id)).toEqual(['o']);
  });

  it('puts the owner first, then whoever has been there longest, then by id', () => {
    const members = [
      member('b', { since: FEB }),
      member('a', { since: FEB }),
      member('o', { role: 'owner', since: FEB }),
    ];
    const early = { ...member('b2', { since: JAN }), accountId: 'account-b' };

    expect(seenByOwner(members).map(({ id }) => id)).toEqual(['o', 'a', 'b']);
    expect(seenByOwner([...members, early]).map(({ id }) => id)).toEqual(['o', 'b2', 'a', 'b']);
  });
});

describe('ownerNameOf', () => {
  it('is the name of the owner', () => {
    expect(ownerNameOf([ANA, OWNER], ACCOUNTS)).toBe('Olga');
  });

  it('is null with no owner, or one whose account is closed', () => {
    expect(ownerNameOf([ANA], ACCOUNTS)).toBeNull();
    expect(ownerNameOf([ANA, member('c', { role: 'owner' })], ACCOUNTS)).toBeNull();
  });

  it('BR-009-16: still names an owner whose account is only deactivated', () => {
    expect(ownerNameOf([member('b', { role: 'owner' })], ACCOUNTS)).toBe('Bia');
  });
});

describe('whyOwnerStays (BR-011-11, BR-011-40)', () => {
  it('the ownership is passed first while somebody else is in the office', () => {
    expect(whyOwnerStays(1)).toBe('OFFICE_HANDOVER_REQUIRED');
    expect(whyOwnerStays(2)).toBe('OFFICE_HANDOVER_REQUIRED');
  });

  it('the last member stays', () => {
    expect(whyOwnerStays(0)).toBe('OFFICE_LAST_MEMBER');
  });
});

describe('whyClosureWaits (BR-011-40, BR-010-13, BR-009-22)', () => {
  it('the holder who owns the office waits while anybody else is there, deactivated ones included', () => {
    for (const others of [['active'], ['deactivated'], ['closed', 'deactivated']]) {
      expect(whyClosureWaits('owner', 'holder', others)).toBe('ACCOUNT_OWNS_OFFICE_WITH_MEMBERS');
    }
  });

  it('Q22: an admin closes a deactivated owner unless another account is active', () => {
    expect(whyClosureWaits('owner', 'admin', ['deactivated', 'active'])).toBe(
      'ACCOUNT_OWNS_OFFICE_WITH_ACTIVE_MEMBER',
    );
    expect(whyClosureWaits('owner', 'admin', ['deactivated', 'deactivated'])).toBeNull();
  });

  it('an owner who is alone never waits, and a closed colleague is nobody', () => {
    for (const by of ['holder', 'admin'] as const) {
      expect(whyClosureWaits('owner', by, [])).toBeNull();
      expect(whyClosureWaits('owner', by, ['closed'])).toBeNull();
    }
  });

  it('a plain member never waits', () => {
    for (const by of ['holder', 'admin'] as const) {
      expect(whyClosureWaits('member', by, ['active', 'deactivated'])).toBeNull();
    }
  });
});
