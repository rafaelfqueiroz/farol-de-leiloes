// SPEC-011 BR-011-43 (BR-009-22): what `npm run offices:pass-ownership` decides and what it says. Pure:
// no I/O and no Nest, so every case is unit-tested (TS-01). PassOwnershipCommand reads and writes, and
// run.ts prints.
//
//   npm run offices:pass-ownership -- --to <e-mail> [--office <id>] [--confirm <code>]
//
// Without --confirm it only shows what would be done, and a code. The code is NOT a secret and proves
// nothing about who runs the command: it is a digest of what was shown, so that a person cannot confirm
// something other than what they checked.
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

/** `releaseOwed`: the ownership passed, and a former owner's payment method is still there. */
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

/** What the code stands for. */
export interface CodeFacts {
  readonly officeId: string;
  /** The present owner's membership; null for an office with none. */
  readonly ownerId: string | null;
  /** The receiving membership. */
  readonly toId: string;
  /**
   * `offices.memberChangeCount`. It only grows, by one with every change of the members or of the
   * ownership, so a code is never right again after one, also when the ownership passed and came back.
   */
  readonly turns: number;
}

export function codeOf({ officeId, ownerId, toId, turns }: CodeFacts): string {
  return createHash('sha256')
    .update(JSON.stringify([officeId, ownerId, toId, turns]))
    .digest('hex')
    .slice(0, CODE_LENGTH);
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
  readonly code: string;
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
    code: codeOf({
      officeId: office.id,
      ownerId: owner?.id ?? null,
      toId: to.id,
      turns: office.memberChangeCount,
    }),
  };
}

const MAX_NAME = 100;
/** Controls, direction marks, characters that are not drawn, and line breaks of every kind. */
const NOT_TEXT = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]+/gu;

/**
 * A name as its owner typed it, made safe for a terminal: it can neither move the cursor, nor start a
 * line, nor close its quotes, so it never passes for another line of what the person checks.
 */
function quoted(name: string | null): string {
  const text = (name ?? '')
    .replace(NOT_TEXT, ' ')
    .replace(/\S+@\S+/g, '[address]')
    .replace(/["“”]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
  if (text === '') return '(no name)';
  const letters = [...text];
  return `"${letters.slice(0, MAX_NAME).join('')}${letters.length > MAX_NAME ? '…' : ''}"`;
}

const officeText = ({ office }: Standing) => `${quoted(office.name)} (${office.id})`;
const confirmWith = ({ code }: Standing) =>
  `run the same command again with this at the end:\n\n  --confirm ${code}\n`;

const REQUEST_TEXT: Record<Standing['request'], string> = {
  none: 'none',
  same: 'one, to the same person. It is dropped',
  another: 'one, to another member. It is dropped',
};

/** BR-012-31. One line, with no price and no plan name. */
function planText({ plan, paidUntil, openCheckout }: OfficePlanOutlook): string {
  const date = paidUntil && `${formatBrasiliaDate(paidUntil)} (Brasília)`;
  const stays = date
    ? ' The plan stays until that date.'
    : ' The plan stays until the end of the paid period.';
  const text = {
    in_effect:
      `in effect${date ? `, paid until ${date}` : ''}. ` +
      `Its payment method is removed and its renewal stops.${stays}`,
    cancelled:
      `cancelled, ${date ? `in effect until ${date}` : 'still in effect'}. ` +
      `Its payment method is removed.${stays}`,
    charge_failed:
      'in effect, with a charge that failed. Its payment method is removed and its renewal stops. ' +
      'The charge stays due: the new owner pays it, or the plan ends.',
    ended: 'ended. A payment method that is still there is removed.',
    none: 'none',
  }[plan];
  if (!openCheckout) return text;
  return `${text}${plan === 'none' ? '.' : ''} A checkout that is open is closed.`;
}

/** The dry run. The person decides on this, so it says all that will change. */
export function outlookText(standing: Standing, plan: OfficePlanOutlook): string {
  const { owner, to, request, alreadyOwner } = standing;
  if (alreadyOwner) {
    if (!plan.releaseOwed) return alreadyOwnerText(standing);
    return (
      alreadyOwnerText(standing) +
      'A former owner’s payment method is still being removed. The platform tries every 10 minutes.\n' +
      `To try now, ${confirmWith(standing)}`
    );
  }
  const person = (name: string | null, status: string) => `${quoted(name)}, account ${status}`;
  const rows = [
    ['Office', officeText(standing)],
    ['Owner now', owner ? person(owner.name, owner.status) : 'none'],
    ['Takes over', person(to.account.name, to.account.status)],
    ['Open request', REQUEST_TEXT[request]],
    ['Plan', planText(plan)],
    ...(plan.releaseOwed
      ? [['Release', 'the one of an earlier change is not finished. This change also finishes it']]
      : []),
  ].map(([label, text]) => `  ${`${label}:`.padEnd(15)}${text}`);
  return [
    'Dry run: nothing was changed. This is what would be done.',
    '',
    ...rows,
    '',
    `Check every line. To do it, ${confirmWith(standing)}`,
  ].join('\n');
}

export function alreadyOwnerText(standing: Standing): string {
  const { name } = standing.to.account;
  return `Nothing to pass: ${quoted(name)} already owns ${officeText(standing)}. Nothing was changed.\n`;
}

export function passedText(standing: Standing): string {
  return `Done: ${quoted(standing.to.account.name)} now owns ${officeText(standing)}.\n`;
}

export const RELEASING_TEXT =
  'Now removing the former owner’s payment method. This can take a few minutes.\n' +
  'It is safe to interrupt: the ownership stays as it is, and the platform goes on with the removal every 10 minutes.\n';

export function releasedText(finished: boolean): string {
  if (finished) {
    return 'Finished: no payment method of a former owner is left, and nothing more is charged to one.\n';
  }
  return (
    'Not finished: the payment method is not removed yet. The ownership stays as it is.\n' +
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
    'the code does not match how the office stands now. Run the command without --confirm and check again.',
};

export function refusalText(refusal: Refusal): string {
  return `Refused (${refusal}): ${REFUSAL_TEXT[refusal]}\nNothing was changed.\n`;
}

/** `code`: a stable one, never the message of a driver or of the payment provider (SC-15). */
export function failureText(code: string): string {
  return `Failed: ${code}. Run the command without --confirm to see how the office stands now.\n`;
}
