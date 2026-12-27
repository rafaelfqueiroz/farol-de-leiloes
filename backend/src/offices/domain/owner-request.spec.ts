// SPEC-011 BR-011-39: the request to take over an office: how it stands, who may receive it, who sees
// it, and when the next e-mail may go. Hand-written expectations (TS-04), 100% branches (TS-24).
import { describe, expect, it } from 'vitest';
import {
  blocksAnother,
  type OwnerRequest,
  ownerRequestEmailFrom,
  ownerRequestSeenBy,
  ownerRequestState,
  ownerRequestUntil,
  type PresentMember,
  whyCannotReceive,
} from './owner-request.js';

const ASKED = new Date('2099-01-12T18:30:00.000Z');
const UNTIL = new Date('2099-01-19T18:30:00.000Z');
const DAY_AFTER = new Date('2099-01-13T18:30:00.000Z');
const before = (at: Date) => new Date(at.getTime() - 1);

const REQUEST: OwnerRequest = {
  to: 'bia',
  by: 'ana',
  askedAt: ASKED,
  until: UNTIL,
  declinedAt: null,
};
const DECLINED: OwnerRequest = { ...REQUEST, declinedAt: DAY_AFTER };
const member = (id: string, over: Partial<PresentMember> = {}): PresentMember => ({
  id,
  role: 'member',
  account: { name: `Nome ${id}`, status: 'active' },
  ownerRequestEmailAt: null,
  ...over,
});
const ANA = member('ana', { role: 'owner' });
const BIA = member('bia');
const CAIO = member('caio');
const TEAM = [ANA, BIA, CAIO];

describe('ownerRequestUntil', () => {
  it('BR-011-39: the colleague has 7 days', () => {
    expect(ownerRequestUntil(ASKED)).toEqual(UNTIL);
  });
});

describe('ownerRequestState', () => {
  it('BR-011-39: is open until the 7 days are over, and expired from that instant on', () => {
    expect(ownerRequestState(REQUEST, TEAM, ASKED)).toBe('open');
    expect(ownerRequestState(REQUEST, TEAM, before(UNTIL))).toBe('open');
    expect(ownerRequestState(REQUEST, TEAM, UNTIL)).toBe('expired');
  });

  it('a declined one stays declined, also once its 7 days are over', () => {
    expect(ownerRequestState(DECLINED, TEAM, DAY_AFTER)).toBe('declined');
    expect(ownerRequestState(DECLINED, TEAM, UNTIL)).toBe('declined');
  });

  it.each([
    ['the colleague is no longer in the office', [ANA, CAIO]],
    ['the owner who asked is no longer in the office', [BIA, CAIO]],
    ['somebody else is the owner', [member('ana'), BIA, member('caio', { role: 'owner' })]],
    ['the colleague is the owner already', [member('ana'), member('bia', { role: 'owner' })]],
  ])('falls when %s, declined or not', (_label, present) => {
    expect(ownerRequestState(REQUEST, present, ASKED)).toBe('fallen');
    expect(ownerRequestState(DECLINED, present, DAY_AFTER)).toBe('fallen');
  });

  it('stands while the account of either of them is only deactivated', () => {
    const away = { account: { name: 'Nome', status: 'deactivated' } };
    const present = [member('ana', { role: 'owner', ...away }), member('bia', away)];

    expect(ownerRequestState(REQUEST, present, ASKED)).toBe('open');
  });
});

describe('whyCannotReceive', () => {
  it('Q15: only a member whose account is active can receive the office', () => {
    expect(whyCannotReceive(BIA)).toBeNull();
    for (const status of ['deactivated', 'pending']) {
      expect(whyCannotReceive(member('bia', { account: { name: 'Bia', status } }))).toBe(
        'OFFICE_HANDOVER_TARGET_INACTIVE',
      );
    }
  });

  it('whoever is not in the office is not found', () => {
    expect(whyCannotReceive(undefined)).toBe('OFFICE_MEMBER_NOT_FOUND');
  });
});

describe('blocksAnother: one request at a time', () => {
  const sent = member('bia', { ownerRequestEmailAt: ASKED });

  it('an open one blocks another, to the same colleague or not', () => {
    expect(blocksAnother(REQUEST, sent, [ANA, sent, CAIO], ASKED)).toBe(true);
    expect(blocksAnother(REQUEST, CAIO, [ANA, sent, CAIO], ASKED)).toBe(true);
  });

  it('one whose e-mail did not go out can be made again to the same colleague, and to nobody else', () => {
    expect(blocksAnother(REQUEST, BIA, TEAM, ASKED)).toBe(false);
    expect(blocksAnother(REQUEST, CAIO, TEAM, ASKED)).toBe(true);
  });

  it('none, a declined, an expired or a fallen one blocks nothing', () => {
    expect(blocksAnother(null, BIA, TEAM, ASKED)).toBe(false);
    expect(blocksAnother(DECLINED, CAIO, TEAM, DAY_AFTER)).toBe(false);
    expect(blocksAnother(REQUEST, CAIO, TEAM, UNTIL)).toBe(false);
    expect(blocksAnother(REQUEST, CAIO, [ANA, CAIO], ASKED)).toBe(false);
  });
});

describe('ownerRequestEmailFrom', () => {
  it('Q27: the same colleague gets one in 24 hours, and the refusal says from when', () => {
    expect(ownerRequestEmailFrom(ASKED, ASKED)).toEqual(DAY_AFTER);
    expect(ownerRequestEmailFrom(ASKED, before(DAY_AFTER))).toEqual(DAY_AFTER);
    expect(ownerRequestEmailFrom(ASKED, DAY_AFTER)).toBeNull();
  });

  it('with none that counts it may go at once', () => {
    expect(ownerRequestEmailFrom(null, ASKED)).toBeNull();
  });
});

describe('ownerRequestSeenBy', () => {
  const seenBy = (id: string, request: OwnerRequest | null, now: Date, present = TEAM) =>
    ownerRequestSeenBy(id, request, present, now);
  const shown = { memberId: 'bia', memberName: 'Nome bia', askedAt: ASKED, until: UNTIL };

  it('the owner sees the open one, and whether its e-mail went out', () => {
    expect(seenBy('ana', REQUEST, ASKED)).toEqual({ ...shown, status: 'open', emailSent: false });
    const present = [ANA, member('bia', { ownerRequestEmailAt: ASKED })];
    expect(seenBy('ana', REQUEST, ASKED, present)).toEqual({
      ...shown,
      status: 'open',
      emailSent: true,
    });
  });

  it('the owner sees how the last one ended', () => {
    expect(seenBy('ana', DECLINED, DAY_AFTER)).toMatchObject({ status: 'declined' });
    expect(seenBy('ana', REQUEST, UNTIL)).toMatchObject({ status: 'expired' });
  });

  it('the colleague sees it only while it is open, and nothing of its e-mail', () => {
    expect(seenBy('bia', REQUEST, ASKED)).toEqual({ ...shown, status: 'open' });
    expect(seenBy('bia', DECLINED, DAY_AFTER)).toBeNull();
    expect(seenBy('bia', REQUEST, UNTIL)).toBeNull();
  });

  it('nobody else sees it, and a fallen one is seen by nobody', () => {
    expect(seenBy('caio', REQUEST, ASKED)).toBeNull();
    expect(seenBy('caio', DECLINED, DAY_AFTER)).toBeNull();
    expect(seenBy('ana', REQUEST, ASKED, [ANA, CAIO])).toBeNull();
    expect(seenBy('ana', null, ASKED)).toBeNull();
  });
});
