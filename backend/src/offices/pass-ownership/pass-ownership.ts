// SPEC-011 BR-011-43 (BR-009-22): what `npm run offices:pass-ownership` decides and what it says. Pure:
// no I/O and no Nest, so every case is unit-tested (TS-01). PassOwnershipCommand reads and writes, and
// run.ts prints.
//
//   npm run offices:pass-ownership -- --to <e-mail> [--office <id>] [--confirm <code>]
//
// Without --confirm it only shows what would be done, and a code. The code is NOT a secret and proves
// nothing about who runs the command: it is a digest of all that was shown (`codeOf`), so the code of an
// earlier view is refused once something in it is different.
//
// SC-15: the texts here have the names of the office and of two people, so they go to the standard
// output only, never to the Logger. None has an e-mail address, and no argument is echoed.
import { createHash } from 'node:crypto';
import { canonicalObjectId, isObjectIdString } from '../../access/owner-filter.js';
import {
  type MemberAccounts,
  presentOf,
  type PresentMembership,
  type StoredMembership,
} from '../../access/relationships/office-memberships.store.js';
import { formatBrasiliaDate } from '../../common/clock/brasilia-time.js';
import type { OfficePlanOutlook } from '../contracts/office-owner-change.listener.js';
import { ownerRequestState, whyCannotReceive } from '../domain/owner-request.js';
import type { OfficeForOperator } from '../offices.repository.js';

export const PASS_OWNERSHIP_USAGE =
  'usage: npm run offices:pass-ownership -- --to <e-mail of who takes over> [--office <id>] [--confirm <code>]';

/** `releaseOwed`: the person is the owner, and the release of a former one is not finished. */
export const EXIT = { done: 0, refused: 1, releaseOwed: 2 } as const;
export type ExitCode = (typeof EXIT)[keyof typeof EXIT];

export interface PassOwnershipRequest {
  /** Of the member who takes over. */
  readonly email: string;
  readonly officeId?: string;
  /** Absent: a dry run. */
  readonly code?: string;
}

export type PassOwnershipArgs =
  | { readonly ok: true; readonly request: PassOwnershipRequest }
  | { readonly ok: false; readonly error: string };

const CODE_LENGTH = 10;
const CODE = new RegExp(`^[0-9a-f]{${CODE_LENGTH}}$`);
const FLAGS = ['--to', '--office', '--confirm'];

/** `--flag value` or `--flag=value`, each once. No value is echoed: it may be an address (SC-15). */
export function parsePassOwnershipArgs(argv: readonly string[]): PassOwnershipArgs {
  const refused = (error: string) =>
    ({ ok: false, error: `${error}; ${PASS_OWNERSHIP_USAGE}` }) as const;
  const values = new Map<string, string>();
  const rest = [...argv];
  for (let arg = rest.shift(); arg !== undefined; arg = rest.shift()) {
    const [flag = '', ...inline] = arg.split('=');
    if (!FLAGS.includes(flag) || values.has(flag)) return refused('unknown or repeated argument');
    const value = inline.length > 0 ? inline.join('=') : rest.shift();
    // A --confirm with nothing after it is a mistake, never a dry run.
    if (!value || value.startsWith('--')) return refused(`${flag} needs a value`);
    values.set(flag, value);
  }
  const [email, officeId, code] = FLAGS.map((flag) => values.get(flag));
  if (email === undefined) return refused('--to is required');
  if (!email.includes('@')) return refused('--to takes an e-mail address');
  if (officeId !== undefined && !isObjectIdString(officeId)) {
    return refused('--office takes the id of an office');
  }
  if (code !== undefined && !CODE.test(code)) {
    return refused('--confirm takes the code of a dry run');
  }
  return {
    ok: true,
    request: {
      email,
      ...(officeId !== undefined ? { officeId: canonicalObjectId(officeId) } : {}),
      ...(code !== undefined ? { code } : {}),
    },
  };
}

/** The first three are the answers of the product's own rules, `whyCannotReceive` and BR-002-21. */
export type Refusal =
  | 'OFFICE_MEMBER_NOT_FOUND'
  | 'OFFICE_HANDOVER_TARGET_INACTIVE'
  | 'ADMIN_ACCOUNT'
  | 'ACCOUNT_NOT_FOUND'
  | 'CODE_OUT_OF_DATE';

/** How an office stands for a change of its owner to one of its members. */
export interface Standing {
  readonly office: { readonly id: string; readonly name: string };
  /** Whatever the state of the account: it is shown, and never refuses (BR-011-43). */
  readonly owner: {
    /** The membership. */
    readonly id: string;
    /** Null once the account's data was erased. */
    readonly name: string | null;
    readonly status: string;
  } | null;
  readonly to: PresentMembership;
  readonly alreadyOwner: boolean;
  /** The request open inside the product: to this person, to another member, or none. */
  readonly request: 'none' | 'same' | 'another';
  /**
   * `offices.memberChangeCount`. It only grows, by one with every change of the members or of the
   * ownership, so the code is another one after it, also when the ownership passed and came back.
   */
  readonly turns: number;
}

export function standingOf(input: {
  /** As it was before this command took its turn. Null when it is gone. */
  readonly office: OfficeForOperator | null;
  /** The office's current members, and their accounts. */
  readonly members: readonly StoredMembership[];
  readonly accounts: MemberAccounts;
  /** Of the person who takes over. */
  readonly accountId: string;
  readonly now: Date;
}): Standing | Refusal {
  const { office, members, accounts, accountId, now } = input;
  const present = presentOf(members, accounts);
  const to = present.find((member) => member.accountId === accountId);
  if (!office || !to) return 'OFFICE_MEMBER_NOT_FOUND';
  const alreadyOwner = to.role === 'owner';
  const refusal = alreadyOwner ? null : whyCannotReceive(to);
  if (refusal !== null) return refusal;

  const owner = members.find(({ role }) => role === 'owner');
  const account = accounts.get(owner?.accountId ?? '');
  const { ownerRequest: request } = office;
  const open = request !== null && ownerRequestState(request, present, now) === 'open';
  const sameOrAnother = request?.to === to.id ? 'same' : 'another';
  return {
    office: { id: office.id, name: office.name },
    owner: owner
      ? { id: owner.id, name: account?.name ?? null, status: account?.status ?? 'closed' }
      : null,
    to,
    alreadyOwner,
    request: open ? sameOrAnother : 'none',
    turns: office.memberChangeCount,
  };
}

/** Controls, format characters (the marks that turn the direction are of these) and line breaks. */
const NOT_TEXT = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu;
/** With the signs of the full-width and small forms. */
const ADDRESS = /\S*[@\uFE6B\uFF20]\S*/gu;

/**
 * A name in full, on one line. Only what is not text, blanks in a row, double quotes and addresses
 * (SC-15) are shown as something else. It may still hold any text, ours included. What tells it from
 * ours is its place: it comes last, after what we know of the office or of the account, and `lineOf`
 * indents the rows it goes on in.
 */
function quoted(name: string | null): string {
  const text = (name ?? '')
    .replace(NOT_TEXT, ' ')
    .replace(ADDRESS, '[address]')
    .replaceAll('"', "'")
    .replace(/\s+/g, ' ')
    .trim();
  return text === '' ? '(no name)' : `"${text}"`;
}

/** One line of what the person checks: its label and its text. */
type Row = readonly [label: string, text: string];

const LABEL_COLUMNS = 17;
/** A terminal has 80 columns, and breaks a longer row by itself, with no indent. */
const TEXT_COLUMNS = 80 - LABEL_COLUMNS;
/** The characters that Unicode calls wide start at U+1100. The narrow ones after it count as two as well. */
const MAYBE_WIDE = /[\u1100-\u{10FFFF}]/gu;

const fits = (text: string) =>
  [...text].length + (text.match(MAYBE_WIDE) ?? []).length <= TEXT_COLUMNS;

/** `text` in rows that fit, broken at a space, or anywhere in a word that is longer than a row. */
function rowsThatFit(text: string): string[] {
  const rows: string[] = [];
  let row = '';
  for (const word of text.split(' ')) {
    if (!fits(`${row} ${word}`)) {
      rows.push(row);
      row = '';
    } else if (row !== '') {
      row += ' ';
    }
    for (const letter of word) {
      if (!fits(row + letter)) {
        rows.push(row);
        row = '';
      }
      row += letter;
    }
  }
  return [...rows, row];
}

/** No row but the first begins where a label does, whatever the text is. */
const lineOf = ([label, text]: Row) =>
  `  ${label}:`.padEnd(LABEL_COLUMNS) + rowsThatFit(text).join(`\n${' '.repeat(LABEL_COLUMNS)}`);

const officeRow = ({ office }: Standing): Row => ['Office', `${office.id}, ${quoted(office.name)}`];
const personRow = (label: string, name: string | null, status: string): Row => [
  label,
  `account ${status}, ${quoted(name)}`,
];

const REQUEST_TEXT: Record<Standing['request'], string> = {
  none: 'none',
  same: 'one, to the same person. It is dropped',
  another: 'one, to another member. It is dropped',
};

/** BR-012-31. With no price and no plan name. */
function planText({ plan, paidUntil, openCheckout }: OfficePlanOutlook): string {
  const date = paidUntil && `${formatBrasiliaDate(paidUntil)} (Brasília)`;
  const stays = date
    ? ' The plan stays until that date.'
    : ' The plan stays until the end of the paid period.';
  const dropped = ' Any scheduled change of plan or unpaid upgrade is dropped.';
  const text = {
    in_effect:
      `in effect${date ? `, paid until ${date}` : ''}. ` +
      `Its payment method is removed and its renewal stops.${dropped}${stays}`,
    cancelled:
      `cancelled, ${date ? `in effect until ${date}` : 'still in effect'}. ` +
      `Its payment method is removed.${dropped}${stays}`,
    charge_failed:
      `in effect, with a charge that failed. Its payment method is removed and its renewal stops.${dropped} ` +
      'The charge stays due: the new owner pays it, or the plan ends.',
    ended: 'ended. A payment method that is still there is removed.',
    none: 'none',
  }[plan];
  if (!openCheckout) return text;
  return `${text}${plan === 'none' ? '.' : ''} A checkout that is open is closed.`;
}

/** Every line the person checks. The dry run prints them, and the code is of them. */
function rowsOf(standing: Standing, plan: OfficePlanOutlook): Row[] {
  const { owner, to, request } = standing;
  return [
    officeRow(standing),
    owner ? personRow('Owner now', owner.name, owner.status) : ['Owner now', 'none'],
    personRow('Takes over', to.account.name, to.account.status),
    ['Open request', REQUEST_TEXT[request]],
    ['Plan', planText(plan)],
    ...(plan.releaseOwed
      ? [
          [
            'Release',
            'the one of an earlier change is not finished. This change also finishes it',
          ] as const,
        ]
      : []),
  ];
}

/**
 * The digest of every line shown, and of what a line does not say in full: the ids, the turns, the names
 * as they were typed, and the instant of a date. JSON of a list keeps each value apart, so two different
 * views never make the same text.
 */
export function codeOf(standing: Standing, plan: OfficePlanOutlook): string {
  const { office, owner, to, turns } = standing;
  const shown = [
    [office.id, owner?.id ?? null, to.id, turns],
    [office.name, owner?.name ?? null, to.account.name],
    plan.paidUntil?.toISOString() ?? null,
    rowsOf(standing, plan),
  ];
  return createHash('sha256').update(JSON.stringify(shown)).digest('hex').slice(0, CODE_LENGTH);
}

/**
 * The dry run: how the office stands, and what the change does to an open request, to the plan and to a
 * release that is owed. What it does every time is in the runbook, office-ownership.md.
 */
export function outlookText(standing: Standing, plan: OfficePlanOutlook): string {
  const confirm = `run the same command again with this at the end:\n\n  --confirm ${codeOf(standing, plan)}\n`;
  if (standing.alreadyOwner) {
    if (!plan.releaseOwed) return alreadyOwnerText(standing, 'nothing');
    return (
      alreadyOwnerText(standing, 'nothing') +
      'Something of a former owner’s payment is still being removed. The platform tries every 10 minutes.\n' +
      `To try now, ${confirm}`
    );
  }
  return [
    'Dry run: nothing was changed. This is what would be done.',
    '',
    ...rowsOf(standing, plan).map(lineOf),
    '',
    `Check every line. To do it, ${confirm}`,
  ].join('\n');
}

/** Which office, and who owns it now. */
function ownerLines(standing: Standing): string {
  const { name, status } = standing.to.account;
  return `${lineOf(officeRow(standing))}\n${lineOf(personRow('Owner now', name, status))}\n`;
}

/** `next`: what this run still does, the release of a former owner that is owed or nothing at all. */
export function alreadyOwnerText(standing: Standing, next: 'nothing' | 'release'): string {
  const unchanged = next === 'release' ? 'The ownership was not changed.' : 'Nothing was changed.';
  return `Nothing to pass: this account is already the owner.\n${ownerLines(standing)}${unchanged}\n`;
}

export function passedText(standing: Standing): string {
  return `Done: the ownership was passed.\n${ownerLines(standing)}`;
}

export const RELEASING_TEXT =
  'Now removing any payment method, renewal or checkout of a former owner that is still there. This can take a few minutes.\n' +
  'It is safe to interrupt: the ownership stays as it is, and the platform goes on with this every 10 minutes.\n';

export function releasedText(finished: boolean): string {
  if (finished) {
    return 'Finished: no payment method of a former owner is left, and nothing more is charged to one.\n';
  }
  return (
    'Not finished: a payment method, a renewal or a checkout of a former owner is still there. The ownership stays as it is.\n' +
    'The platform tries again every 10 minutes. To try now, run the same command again.\n' +
    'If it goes on, see "An office passed to another owner" in docs/runbooks/stripe-billing.md.\n'
  );
}

const REFUSAL_TEXT: Record<Refusal, string> = {
  ACCOUNT_NOT_FOUND: 'no account has this e-mail address.',
  OFFICE_MEMBER_NOT_FOUND:
    'this account is not a current member of an office, or not of the one in --office.',
  OFFICE_HANDOVER_TARGET_INACTIVE: 'this account is not active, so it cannot own an office.',
  ADMIN_ACCOUNT: 'this account is an admin of the platform, so it cannot own an office.',
  CODE_OUT_OF_DATE:
    'something that the dry run showed is different now, or the code is not of this person. Run the command without --confirm and check again.',
};

export function refusalText(refusal: Refusal): string {
  return `Refused (${refusal}): ${REFUSAL_TEXT[refusal]}\nNothing was changed.\n`;
}

/** `code`: a stable one, never the message of a driver or of the payment provider (SC-15). */
export function failureText(code: string): string {
  return `Failed: ${code}. Run the command without --confirm to see how the office stands now.\n`;
}
