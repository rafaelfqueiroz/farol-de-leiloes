// SPEC-011 BR-011-39: the request to take over an office: how it stands, who may receive one, who sees
// it, and when an e-mail about it may go. Pure (AR-05): the time is an argument (AR-24).
import type { OfficeRole } from '../../access/domain/personas.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** BR-011-39: how long the colleague has to accept. */
export const OWNER_REQUEST_VALID_MS = 7 * DAY_MS;
/** BR-011-39: the same colleague gets one of these e-mails in this time. */
export const OWNER_REQUEST_EMAIL_INTERVAL_MS = DAY_MS;

/** The last request of the office. `to` and `by` are membership ids (BR-011-07). */
export interface OwnerRequest {
  readonly to: string;
  readonly by: string;
  readonly askedAt: Date;
  readonly until: Date;
  /** Null unless the colleague said no. */
  readonly declinedAt: Date | null;
}

/** A current member whose account is not closed: one that is has left for good. */
export interface PresentMember {
  readonly id: string;
  readonly role: OfficeRole;
  readonly account: { readonly name: string; readonly status: string };
  /** When the last e-mail about such a request went to them, or was about to; null when none counts. */
  readonly ownerRequestEmailAt: Date | null;
}

/**
 * `open` can be accepted. `declined` and `expired` are what the owner is told of the last one.
 * `fallen`: one of the two is no longer there, or the owner is another: as if there were none.
 */
export type OwnerRequestState = 'open' | 'declined' | 'expired' | 'fallen';

export interface OwnerRequestView {
  readonly memberId: string;
  readonly memberName: string;
  readonly status: Exclude<OwnerRequestState, 'fallen'>;
  readonly askedAt: Date;
  readonly until: Date;
  /**
   * For the owner only: false when the e-mail surely did not go out, and the request can be made again
   * at once. True also when that is not known.
   */
  readonly emailSent?: boolean;
}

export function ownerRequestUntil(askedAt: Date): Date {
  return new Date(askedAt.getTime() + OWNER_REQUEST_VALID_MS);
}

/** `present`: everybody who is in the office now (`PresentMember`). */
export function ownerRequestState(
  request: OwnerRequest,
  present: readonly PresentMember[],
  now: Date,
): OwnerRequestState {
  const roleOf = (id: string) => present.find((member) => member.id === id)?.role;
  if (roleOf(request.to) !== 'member' || roleOf(request.by) !== 'owner') return 'fallen';
  if (request.declinedAt !== null) return 'declined';
  return now.getTime() < request.until.getTime() ? 'open' : 'expired';
}

/** Why this member cannot be asked, or null. `member` is undefined for whoever is not present. */
export function whyCannotReceive(
  member: PresentMember | undefined,
): 'OFFICE_MEMBER_NOT_FOUND' | 'OFFICE_HANDOVER_TARGET_INACTIVE' | null {
  if (!member) return 'OFFICE_MEMBER_NOT_FOUND';
  return member.account.status === 'active' ? null : 'OFFICE_HANDOVER_TARGET_INACTIVE';
}

/**
 * One request at a time: whether the last one stops the owner from asking `to` now. An open one does,
 * except when its own e-mail surely did not go out and it is the same colleague who is asked again.
 */
export function blocksAnother(
  last: OwnerRequest | null,
  to: PresentMember,
  present: readonly PresentMember[],
  now: Date,
): boolean {
  if (last === null || ownerRequestState(last, present, now) !== 'open') return false;
  return last.to !== to.id || to.ownerRequestEmailAt !== null;
}

/** From when another e-mail may go to the colleague, or null when it may go now. */
export function ownerRequestEmailFrom(lastEmailAt: Date | null, now: Date): Date | null {
  if (lastEmailAt === null) return null;
  const from = new Date(lastEmailAt.getTime() + OWNER_REQUEST_EMAIL_INTERVAL_MS);
  return now.getTime() < from.getTime() ? from : null;
}

/**
 * The request as the member `viewerId` may see it, or null. The owner sees the open one and how the
 * last one ended; the colleague, only an open one made to them; anybody else, nothing.
 */
export function ownerRequestSeenBy(
  viewerId: string,
  request: OwnerRequest | null,
  present: readonly PresentMember[],
  now: Date,
): OwnerRequestView | null {
  if (request === null) return null;
  const receiver = present.find(({ id }) => id === request.to);
  const status = ownerRequestState(request, present, now);
  if (!receiver || status === 'fallen') return null;
  const seen = {
    memberId: receiver.id,
    memberName: receiver.account.name,
    status,
    askedAt: request.askedAt,
    until: request.until,
  };
  if (viewerId === request.by) {
    return { ...seen, emailSent: receiver.ownerRequestEmailAt !== null };
  }
  return viewerId === receiver.id && status === 'open' ? seen : null;
}
