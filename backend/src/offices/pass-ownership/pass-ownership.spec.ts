// SPEC-011 BR-011-43: what the operator's command decides and what it says, case by case. What it
// writes is in test/integration/pass-ownership.spec.ts. Every name and address is invented (TS-27).
import { describe, expect, it } from 'vitest';
import type { PresentMembership } from '../../access/relationships/office-memberships.store.js';
import type { OfficePlanOutlook } from '../contracts/office-owner-change.listener.js';
import {
  alreadyOwnerText,
  codeOf,
  EXIT,
  failureText,
  outlookText,
  parsePassOwnershipArgs,
  passedText,
  PASS_OWNERSHIP_USAGE,
  type Refusal,
  refusalText,
  RELEASING_TEXT,
  releasedText,
  type Standing,
  standingOf,
} from './pass-ownership.js';

const OFFICE = '64b7f0000000000000000c01';
const ANA = '64b7f0000000000000000a01';
const BIA = '64b7f0000000000000000a02';
const CAIO = '64b7f0000000000000000a03';
const ANA_ROW = '64b7f0000000000000000b01';
const BIA_ROW = '64b7f0000000000000000b02';
const CAIO_ROW = '64b7f0000000000000000b03';
const NOW = new Date('2099-03-10T12:00:00.000Z');
const CODE = 'a1b2c3d4e5';

describe('the arguments', () => {
  const parse = (...argv: string[]) => parsePassOwnershipArgs(argv);
  const refused = (error: string) => ({ ok: false, error: `${error}; ${PASS_OWNERSHIP_USAGE}` });

  it('without --confirm it is a dry run', () => {
    expect(parse('--to', 'bia@example.test')).toEqual({
      ok: true,
      request: { email: 'bia@example.test' },
    });
  });

  it('takes the three, in any order, with a space or an equals sign, and the id in one spelling', () => {
    const request = { email: 'bia@example.test', officeId: OFFICE, code: CODE };

    expect(parse('--to', 'bia@example.test', '--office', OFFICE, '--confirm', CODE)).toEqual({
      ok: true,
      request,
    });
    expect(
      parse(`--confirm=${CODE}`, `--office=${OFFICE.toUpperCase()}`, '--to=bia@example.test'),
    ).toEqual({ ok: true, request });
  });

  it.each([
    [['bia@example.test']],
    [['--to', 'bia@example.test', '--force']],
    [['--to', 'bia@example.test', '--Confirm', CODE]],
    [['--to', 'bia@example.test', '--to', 'caio@example.test']],
    [['--to', 'bia@example.test', '--confirm', CODE, '--confirm=0000000000']],
    [['--constructor', 'x', '--to', 'bia@example.test']],
  ])('SC-15: an unknown or repeated one is refused and not echoed: %j', (argv) => {
    expect(parse(...argv)).toEqual(refused('unknown or repeated argument'));
  });

  // A --confirm with nothing after it must never pass for a dry run, nor swallow the next argument.
  it.each([
    [['--to'], '--to'],
    [['--to='], '--to'],
    [['--to', '--confirm', CODE], '--to'],
    [['--to', 'bia@example.test', '--confirm'], '--confirm'],
    [['--to', 'bia@example.test', '--confirm='], '--confirm'],
    [['--to', 'bia@example.test', '--confirm', ''], '--confirm'],
    [['--to', 'bia@example.test', '--confirm', '--office', OFFICE], '--confirm'],
    [['--to', 'bia@example.test', '--office'], '--office'],
  ])('one with no value is refused: %j', (argv, flag) => {
    expect(parse(...argv)).toEqual(refused(`${flag} needs a value`));
  });

  it.each([
    [[], '--to is required'],
    [['--confirm', CODE], '--to is required'],
    [['--to', 'Bia Colega'], '--to takes an e-mail address'],
    [['--to', 'bia@example.test', '--office', 'Azul'], '--office takes the id of an office'],
    [['--to', 'bia@example.test', '--confirm', 'yes'], '--confirm takes the code of a dry run'],
    [
      ['--to', 'bia@example.test', '--confirm', `${CODE}0`],
      '--confirm takes the code of a dry run',
    ],
  ])('%j is refused: %s', (argv, error) => {
    expect(parse(...argv)).toEqual(refused(error));
  });
});

const member = (
  id: string,
  accountId: string,
  role: 'owner' | 'member',
): Omit<PresentMembership, 'account'> => ({
  id,
  officeId: OFFICE,
  accountId,
  role,
  code: 'c0de',
  active: true,
  periods: [],
  since: NOW,
  ownerRequestEmailAt: null,
});
const account = (name: string, status: 'active' | 'deactivated' | 'closed' | 'pending') => ({
  name,
  email: `${name}@example.test`,
  emailVerified: true,
  status,
});

/** Ana owns the office; Bia, who takes over, and Caio are members. */
function office(
  over: {
    members?: Omit<PresentMembership, 'account'>[];
    ana?: ReturnType<typeof account> | null;
    bia?: ReturnType<typeof account>;
    request?: { to: string; by?: string; until?: Date; declinedAt?: Date };
    name?: string;
  } = {},
): Parameters<typeof standingOf>[0] {
  const { ana = account('Ana Titular', 'active'), bia = account('Bia Colega', 'active') } = over;
  const { request } = over;
  return {
    office: {
      id: OFFICE,
      name: over.name ?? 'Azul Assessoria',
      memberChangeCount: 7,
      ownerRequest: request
        ? {
            to: request.to,
            by: request.by ?? ANA_ROW,
            askedAt: NOW,
            until: request.until ?? new Date(NOW.getTime() + 1),
            declinedAt: request.declinedAt ?? null,
          }
        : null,
    },
    members: over.members ?? [
      member(ANA_ROW, ANA, 'owner'),
      member(BIA_ROW, BIA, 'member'),
      member(CAIO_ROW, CAIO, 'member'),
    ],
    accounts: new Map([
      ...(ana ? [[ANA, ana] as const] : []),
      [BIA, bia] as const,
      [CAIO, account('Caio Outro', 'active')] as const,
    ]),
    accountId: BIA,
    now: NOW,
  };
}

describe('the code, as the dry run shows it', () => {
  type Office = Parameters<typeof office>[0];
  const codeOfView = (over: Office = {}, plan: Partial<OfficePlanOutlook> = {}, turns = 7) => {
    const input = office(over);
    const standing = standingOf({
      ...input,
      office: input.office && { ...input.office, memberChangeCount: turns },
    });
    if (typeof standing === 'string') throw new Error(standing);
    return /--confirm (\w+)/.exec(outlookText(standing, { ...PLAN, ...plan }))?.[1] ?? '';
  };

  it('is ten characters, and the same for the same view', () => {
    expect(codeOfView()).toMatch(/^[0-9a-f]{10}$/);
    expect(codeOfView()).toBe(codeOfView());
  });

  const rows = (ana: string, bia: string) => [
    member(ana, ANA, 'owner'),
    member(bia, BIA, 'member'),
    member(CAIO_ROW, CAIO, 'member'),
  ];
  it.each<[string, Office, Partial<OfficePlanOutlook>?, number?]>([
    ['the name of the office', { name: 'Verde Assessoria' }],
    ['the end of a long name, which is cut', { name: `${'Azul '.repeat(20)}2` }],
    ['the present owner’s membership', { members: rows(CAIO, BIA_ROW) }],
    ['the present owner’s name', { ana: account('Ana Outra', 'active') }],
    ['the present owner’s account, deactivated', { ana: account('Ana Titular', 'deactivated') }],
    ['the present owner’s account, closed', { ana: account('Ana Titular', 'closed') }],
    ['no owner', { members: rows(ANA_ROW, BIA_ROW).slice(1) }],
    ['the membership of who takes over', { members: rows(ANA_ROW, CAIO) }],
    ['the name of who takes over', { bia: account('Bia Outra', 'active') }],
    ['a request to the same person', { request: { to: BIA_ROW } }],
    ['a request to another member', { request: { to: CAIO_ROW } }],
    ['a plan that is cancelled', {}, { plan: 'cancelled' }],
    ['a plan with a charge that failed', {}, { plan: 'charge_failed' }],
    ['a plan that ended', {}, { plan: 'ended' }],
    ['no plan', {}, { plan: 'none' }],
    ['the date of the plan', {}, { paidUntil: new Date('2099-05-02T01:00:00.000Z') }],
    ['the same day at another hour', {}, { paidUntil: new Date('2099-04-02T01:00:01.000Z') }],
    ['no date', {}, { paidUntil: null }],
    ['a checkout that is open', {}, { openCheckout: true }],
    ['a release that is owed', {}, { releaseOwed: true }],
    ['one more turn', {}, {}, 8],
  ])('is another one for %s', (_label, over, plan, turns) => {
    const long = { name: `${'Azul '.repeat(20)}1` };

    expect([codeOfView(), codeOfView(long)]).not.toContain(codeOfView(over, plan, turns));
  });

  it('is another one when the state of who takes over is another', () => {
    const [active, other] = (['active', 'pending'] as const).map((status) => {
      const standing = shown();
      const to = { ...standing.to, account: account('Bia Colega', status) };
      return /--confirm (\w+)/.exec(outlookText({ ...standing, to }, PLAN))?.[1];
    });

    expect(other).not.toBe(active);
  });

  it('is of the values apart: a text that moves from one to the next makes another one', () => {
    const one = { name: 'Azul","Ana', ana: account('Titular', 'active') };
    const two = { name: 'Azul', ana: account('Ana","Titular', 'active') };

    expect(codeOfView(one)).not.toBe(codeOfView(two));
    // Also between two names that are cut, so that the lines are the same.
    const [azul, ana] = ['A'.repeat(60), 'M'.repeat(50)];
    expect(codeOfView({ name: azul, ana: account(`${ana},${ana}`, 'active') })).not.toBe(
      codeOfView({ name: `${azul},${ana}`, ana: account(ana, 'active') }),
    );
  });

  it('is not the one of a request that ran out meanwhile', () => {
    const until = new Date(NOW.getTime() + 1);
    const later = { ...office({ request: { to: BIA_ROW, until } }), now: until };
    const standing = standingOf(later);
    if (typeof standing === 'string') throw new Error(standing);

    expect(outlookText(standing, PLAN)).not.toContain(
      codeOfView({ request: { to: BIA_ROW, until } }),
    );
  });
});

describe('how the office stands', () => {
  const standing = (input: Parameters<typeof standingOf>[0]): Standing => {
    const answer = standingOf(input);
    if (typeof answer === 'string') throw new Error(answer);
    return answer;
  };

  it('is what the dry run shows', () => {
    expect(standing(office())).toMatchObject({
      office: { id: OFFICE, name: 'Azul Assessoria' },
      owner: { id: ANA_ROW, name: 'Ana Titular', status: 'active' },
      to: { id: BIA_ROW },
      request: 'none',
      alreadyOwner: false,
      turns: 7,
    });
  });

  // Q21: the present owner's account is shown and never refuses.
  it.each(['deactivated', 'closed', 'pending'] as const)(
    'a present owner whose account is %s is shown, and refuses nothing',
    (status) => {
      expect(standing(office({ ana: account('Ana Titular', status) })).owner).toEqual({
        id: ANA_ROW,
        name: 'Ana Titular',
        status,
      });
    },
  );

  it('one whose account is gone has no name, and is still the owner', () => {
    expect(standing(office({ ana: null })).owner).toEqual({
      id: ANA_ROW,
      name: null,
      status: 'closed',
    });
  });

  it('an office with no owner', () => {
    const members = [member(BIA_ROW, BIA, 'member')];

    expect(standing(office({ members }))).toMatchObject({ owner: null, to: { id: BIA_ROW } });
  });

  it('whoever already owns it, also with a deactivated account', () => {
    const members = [member(BIA_ROW, BIA, 'owner')];

    expect(standing(office({ members })).alreadyOwner).toBe(true);
    const bia = account('Bia Colega', 'deactivated');
    expect(standing(office({ members, bia })).alreadyOwner).toBe(true);
  });

  it.each([
    ['to the same person', { to: BIA_ROW }, 'same'],
    ['to another member', { to: CAIO_ROW }, 'another'],
    ['that ran out', { to: BIA_ROW, until: NOW }, 'none'],
    ['that was declined', { to: BIA_ROW, declinedAt: NOW }, 'none'],
    ['of a former owner', { to: BIA_ROW, by: CAIO_ROW }, 'none'],
  ])('a request %s', (_label, request, expected) => {
    expect(standing(office({ request })).request).toBe(expected);
  });

  it.each([
    ['OFFICE_HANDOVER_TARGET_INACTIVE', { bia: account('Bia', 'deactivated') }],
    ['OFFICE_HANDOVER_TARGET_INACTIVE', { bia: account('Bia', 'pending') }],
    ['OFFICE_MEMBER_NOT_FOUND', { bia: account('Bia', 'closed') }],
    ['OFFICE_MEMBER_NOT_FOUND', { members: [member(ANA_ROW, ANA, 'owner')] }],
  ])('%s, the rule of the product: %j', (refusal, over) => {
    expect(standingOf(office(over))).toBe(refusal);
  });

  it('an office that is gone has no member', () => {
    expect(standingOf({ ...office(), office: null })).toBe('OFFICE_MEMBER_NOT_FOUND');
  });
});

const PLAN: OfficePlanOutlook = {
  plan: 'in_effect',
  paidUntil: new Date('2099-04-02T01:00:00.000Z'),
  openCheckout: false,
  releaseOwed: false,
};
const NO_PLAN: OfficePlanOutlook = { ...PLAN, plan: 'none', paidUntil: null };

function shown(over: Partial<Standing> = {}): Standing {
  const answer = standingOf(office());
  if (typeof answer === 'string') throw new Error(answer);
  return { ...answer, ...over };
}

describe('what the dry run says', () => {
  it('word for word', () => {
    expect(outlookText(shown(), PLAN)).toBe(
      [
        'Dry run: nothing was changed. This is what would be done.',
        '',
        `  Office:        "Azul Assessoria" (${OFFICE})`,
        '  Owner now:     "Ana Titular", account active',
        '  Takes over:    "Bia Colega", account active',
        '  Open request:  none',
        '  Plan:          in effect, paid until 01/04/2099 (Brasília). Its payment method is removed and' +
          ' its renewal stops. Any scheduled change of plan or unpaid upgrade is dropped. The plan stays until that date.',
        '',
        'Check every line. To do it, run the same command again with this at the end:',
        '',
        `  --confirm ${codeOf(shown(), PLAN)}`,
        '',
      ].join('\n'),
    );
  });

  const line = (label: string, text: string) =>
    text
      .split('\n')
      .find((row) => row.trim().startsWith(`${label}:`))
      ?.split(/:\s+/)
      .slice(1)
      .join(': ');

  it.each([
    [null, 'none'],
    [{ id: ANA_ROW, name: 'Ana', status: 'deactivated' }, '"Ana", account deactivated'],
    [{ id: ANA_ROW, name: 'Ana', status: 'closed' }, '"Ana", account closed'],
    [{ id: ANA_ROW, name: null, status: 'closed' }, '(no name), account closed'],
  ])('the owner now: %j', (owner, expected) => {
    expect(line('Owner now', outlookText(shown({ owner }), PLAN))).toBe(expected);
  });

  it.each([
    ['same', 'one, to the same person. It is dropped'],
    ['another', 'one, to another member. It is dropped'],
  ] as const)('a request open to %s', (request, expected) => {
    expect(line('Open request', outlookText(shown({ request }), PLAN))).toBe(expected);
  });

  it.each<[string, Partial<OfficePlanOutlook>]>([
    [
      'in effect. Its payment method is removed and its renewal stops. Any scheduled change of plan or unpaid upgrade is dropped. The plan stays until the end of the paid period.',
      { paidUntil: null },
    ],
    [
      'cancelled, in effect until 01/04/2099 (Brasília). Its payment method is removed. Any scheduled change of plan or unpaid upgrade is dropped. The plan stays until that date.',
      { plan: 'cancelled' },
    ],
    [
      'cancelled, still in effect. Its payment method is removed. Any scheduled change of plan or unpaid upgrade is dropped. The plan stays until the end of the paid period.',
      { plan: 'cancelled', paidUntil: null },
    ],
    [
      'in effect, with a charge that failed. Its payment method is removed and its renewal stops. Any scheduled change of plan or unpaid upgrade is dropped. The charge stays due: the new owner pays it, or the plan ends.',
      { plan: 'charge_failed', paidUntil: null },
    ],
    ['ended. A payment method that is still there is removed.', { plan: 'ended', paidUntil: null }],
    ['none', NO_PLAN],
    ['none. A checkout that is open is closed.', { ...NO_PLAN, openCheckout: true }],
    [
      'ended. A payment method that is still there is removed. A checkout that is open is closed.',
      { plan: 'ended', paidUntil: null, openCheckout: true },
    ],
  ])('the plan: %s', (expected, over) => {
    expect(line('Plan', outlookText(shown(), { ...PLAN, ...over }))).toBe(expected);
  });

  it('says that the removal of an earlier owner’s payment method is still owed', () => {
    const owed = 'the one of an earlier change is not finished. This change also finishes it';

    expect(line('Release', outlookText(shown(), { ...PLAN, releaseOwed: true }))).toBe(owed);
    expect(line('Release', outlookText(shown(), PLAN))).toBeUndefined();
  });

  it('whoever already owns it: nothing to pass, and how to finish a release that is owed', () => {
    const already = shown({ alreadyOwner: true });
    const owed = { ...PLAN, releaseOwed: true };
    const start =
      'Nothing to pass: "Bia Colega" is already the owner.\n' +
      `  Office:        "Azul Assessoria" (${OFFICE})\n` +
      'Nothing was changed.\n';

    expect(outlookText(already, PLAN)).toBe(start);
    expect(outlookText(already, owed)).toBe(
      start +
        'Something of a former owner’s payment is still being removed. The platform tries every 10 minutes.\n' +
        `To try now, run the same command again with this at the end:\n\n  --confirm ${codeOf(already, owed)}\n`,
    );
    // With the code: nothing at all, or the release that is owed.
    expect(alreadyOwnerText(already, 'nothing')).toBe(start);
    expect(alreadyOwnerText(already, 'release')).toBe(
      start.replace('Nothing was changed.', 'The ownership was not changed.'),
    );
  });
});

describe('a name, which its owner typed', () => {
  const nameShown = (name: string) => {
    const row = outlookText(shown({ owner: { id: ANA_ROW, name, status: 'active' } }), PLAN)
      .split('\n')
      .find((text) => text.includes('Owner now:'));
    return row?.slice('  Owner now:     '.length);
  };

  it.each([
    [
      'cannot move the cursor or start a line',
      'Ana\u001b[2K\r\nOffice:\u0007',
      '"Ana [2K Office:"',
    ],
    ['cannot turn the text around', 'Ana\u202Eanib\u2028x', '"Ana anib x"'],
    ['cannot close its own quotes', 'Ana", account active "', '"Ana\', account active \'"'],
    [
      'cannot do it with one that looks the same',
      'Ana\u2033, account active',
      '"Ana\', account active"',
    ],
    ['nor a full-width one', 'Ana\uFF02, account active', '"Ana\', account active"'],
    ['nor a low, an ornamental or a modifier one', '\u201EA\u{1F676}B\u02BAC\u275D', "\"'A'B'C'\""],
    ['nor two single ones', "Ana'\u2019, account active", '"Ana\', account active"'],
    ['nor a mark on nothing', 'Ana \u030E, account active', '"Ana , account active"'],
    [
      'cannot pass for another line with blanks',
      `Ana${'\u2800'.repeat(40)}Owner now: none`,
      '"Ana Owner now: none"',
    ],
    ['nor with the other blanks', 'Ana\u{1D159}\u{13441}\u{13442}\u3164\u3000none', '"Ana none"'],
    ['SC-15: shows no address', 'Ana ana.titular@example.test', '"Ana [address]"'],
    ['SC-15: nor one with a full-width sign', 'ana\uFF20example.test', '"[address]"'],
    ['is not left empty', ' \u200b ', '(no name)'],
  ])('%s', (_label, name, expected) => {
    expect(nameShown(name)).toBe(`${expected}, account active`);
  });

  it('is cut at 34 columns, the last one an ellipsis', () => {
    expect(nameShown('á'.repeat(34))).toBe(`"${'á'.repeat(34)}", account active`);
    expect(nameShown('á'.repeat(35))).toBe(`"${'á'.repeat(33)}…", account active`);
    // A wide character takes two.
    expect(nameShown('東'.repeat(17))).toBe(`"${'東'.repeat(17)}", account active`);
    expect(nameShown('東'.repeat(18))).toBe(`"${'東'.repeat(16)}…", account active`);
  });

  it('leaves every line it is on within 80 columns, with the state of the account', () => {
    const name = 'M'.repeat(120);
    const standing = shown({
      office: { id: OFFICE, name },
      owner: { id: ANA_ROW, name, status: 'deactivated' },
      to: { ...shown().to, account: account(name, 'active') },
    });
    const texts = [
      outlookText(standing, PLAN),
      outlookText({ ...standing, alreadyOwner: true }, PLAN),
      passedText(standing),
    ];

    const lines = texts.flatMap((text) => text.split('\n')).filter((row) => row.includes('MMM'));
    expect(lines).toHaveLength(3 + 2 + 2);
    expect(lines.filter((row) => row.length > 80)).toEqual([]);
    expect(lines[1]).toMatch(/…", account deactivated$/);
  });
});

describe('what the change says', () => {
  it('word for word', () => {
    expect(passedText(shown())).toBe(
      `Done: "Bia Colega" is now the owner.\n  Office:        "Azul Assessoria" (${OFFICE})\n`,
    );
    expect(RELEASING_TEXT).toBe(
      'Now removing any payment method that a former owner left. This can take a few minutes.\n' +
        'It is safe to interrupt: the ownership stays as it is, and the platform goes on with the removal every 10 minutes.\n',
    );
    expect(releasedText(true)).toBe(
      'Finished: no payment method of a former owner is left, and nothing more is charged to one.\n',
    );
    expect(releasedText(false)).toBe(
      'Not finished: a payment method, a renewal or a checkout of a former owner is still there. The ownership stays as it is.\n' +
        'The platform tries again every 10 minutes. To try now, run the same command again.\n' +
        'If it goes on, see "An office passed to another owner" in docs/runbooks/stripe-billing.md.\n',
    );
    expect(failureText('MongoNetworkError')).toBe(
      'Failed: MongoNetworkError. Run the command without --confirm to see how the office stands now.\n',
    );
  });

  it.each<[Refusal, string]>([
    ['ACCOUNT_NOT_FOUND', 'no account has this e-mail address.'],
    [
      'OFFICE_MEMBER_NOT_FOUND',
      'this account is not a current member of an office, or not of the one in --office.',
    ],
    ['OFFICE_HANDOVER_TARGET_INACTIVE', 'this account is not active, so it cannot own an office.'],
    ['ADMIN_ACCOUNT', 'this account is an admin of the platform, so it cannot own an office.'],
    [
      'CODE_OUT_OF_DATE',
      'something that the dry run showed is different now, or the code is not of this person. Run the command without --confirm and check again.',
    ],
  ])('%s', (refusal, reason) => {
    expect(refusalText(refusal)).toBe(`Refused (${refusal}): ${reason}\nNothing was changed.\n`);
  });

  it('the exit codes', () => {
    expect(EXIT).toEqual({ done: 0, refused: 1, releaseOwed: 2 });
  });
});
