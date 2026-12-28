// SPEC-011 / AR-08, AR-12: the only file that touches the `offices` model. A request reads and renames
// its own office through OwnerScopedRepository. The methods that do not take the office from a
// writable context are listed in ARCHITECTURE §4.
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { type ClientSession, type Model, Types, type UpdateQuery } from 'mongoose';
import type { AccessContext } from '../access/access-context.js';
import { OwnerScopedRepository } from '../access/owner-scoped.repository.js';
import { DomainError } from '../common/errors/domain-error.js';
import { serverOperators } from '../common/mongo/query-safety.js';
import type { OwnerRequest } from './domain/owner-request.js';
import {
  OfficeEntity,
  type OfficeRenameEntity,
  type OwnerChangeEntity,
  type OwnerRequestEntity,
} from './schemas/office.schema.js';

export interface OfficeRecord {
  _id: Types.ObjectId;
  ownerType: 'office';
  ownerId: Types.ObjectId;
  name: string;
  renames: OfficeRenameEntity[];
  ownerRequest?: OwnerRequestEntity;
  ownerChanges: OwnerChangeEntity[];
  subscriptionRef: string;
  memberChangeCount: number;
}

/** What a member's page of the office reads of it. */
export interface OfficeHeader {
  readonly name: string;
  /** The last one, however it stands (domain/owner-request.ts). */
  readonly ownerRequest: OwnerRequest | null;
}

/** What the operator's command reads of an office (BR-011-43). */
export interface OfficeForOperator extends OfficeHeader {
  readonly id: string;
  /** Before the turn that the command takes. */
  readonly memberChangeCount: number;
}

/** In place of a member, as who changed the owner of an office (BR-011-43). */
export const OPERATOR = 'operator';

const FOR_OPERATOR = { name: 1, ownerRequest: 1, memberChangeCount: 1 } as const;

@Injectable()
export class OfficesRepository extends OwnerScopedRepository<OfficeRecord> {
  private readonly offices: Model<OfficeEntity>;

  constructor(@InjectModel(OfficeEntity.name) model: Model<OfficeEntity>) {
    super(model as unknown as Model<OfficeRecord>);
    this.offices = model;
  }

  /**
   * AR-12, BR-011-02: a new office, which owns itself, inside the transaction that also gives it its
   * owner. The payer is a member of nothing yet, so there is no context to create it from. A
   * second office for the same subscription is refused by the unique index (E11000).
   */
  async createByFirstPayment(
    office: { name: string; subscriptionRef: string },
    session: ClientSession,
  ): Promise<string> {
    const id = new Types.ObjectId();
    await this.offices.create([{ ...office, _id: id, ownerType: 'office', ownerId: id }], {
      session,
    });
    return id.toHexString();
  }

  /**
   * BR-011-03, BR-011-07: the new name, and who gave it when. The name it already has changes and
   * records nothing. A read-only office is refused by the write itself (OFFICE_READ_ONLY), which is
   * also asked when the name is the same. Run it in a transaction: the name is read, then written.
   */
  async rename(
    ctx: AccessContext,
    officeId: string,
    rename: { name: string; by: string; at: Date },
    session: ClientSession,
  ): Promise<void> {
    const { name, by, at } = rename;
    const writable = ctx.canWriteOwner({ ownerType: 'office', ownerId: officeId });
    if (writable && (await this.nameOf(ctx, officeId, session)) === name) return;
    const append = { renames: { by: new Types.ObjectId(by), at } };
    await this.updateById(ctx, officeId, { name }, { session, append });
  }

  /**
   * An office the account conducts, or null, without its lists: `renames` and `ownerChanges` grow with
   * the office's life and no reader needs them.
   */
  async headerOf(
    ctx: AccessContext,
    officeId: string,
    session?: ClientSession,
  ): Promise<OfficeHeader | null> {
    const office = await this.offices
      .findOne(
        this.readable(ctx, { _id: { $eq: officeId } }),
        { name: 1, ownerRequest: 1 },
        { session },
      )
      .lean()
      .exec();
    return office && { name: office.name, ownerRequest: toOwnerRequest(office.ownerRequest) };
  }

  /** The name alone. */
  async nameOf(
    ctx: AccessContext,
    officeId: string,
    session?: ClientSession,
  ): Promise<string | null> {
    const office = await this.offices
      .findOne(this.readable(ctx, { _id: { $eq: officeId } }), { name: 1 }, { session })
      .lean()
      .exec();
    return office?.name ?? null;
  }

  /**
   * AR-12, ADR-006: the first write of every transaction that changes who is in the office. Two such
   * transactions conflict here, so the second starts again and reads what the first one left. It works
   * in a read-only office too, whose owner still manages the members (BR-011-38).
   *
   * Nobody goes on without the turn. A context that does not conduct the office is a fault of the
   * caller's code. One that does, and finds no office, began before the office went away: it is
   * FORBIDDEN, as on the next request.
   */
  async takeMemberTurn(
    ctx: AccessContext,
    officeId: string,
    session: ClientSession,
  ): Promise<void> {
    if (!ctx.canReadOwner({ ownerType: 'office', ownerId: officeId })) {
      throw new Error('Only who conducts an office takes the turn of its members (AR-12)');
    }
    const taken = await this.offices
      .updateOne(
        this.readable(ctx, { _id: { $eq: officeId } }),
        { $inc: { memberChangeCount: 1 } },
        { timestamps: false, session },
      )
      .exec();
    if (taken.matchedCount === 0) throw new DomainError('FORBIDDEN');
  }

  /**
   * AR-12, ADR-006: the same turn, for the closure of a member's account, which has no context: the
   * transactions that close it and that end its membership. The office comes from the stored membership.
   * An office that is not there has no other members to protect, so it stops no closure.
   */
  async takeMemberTurnForClosure(officeId: string, session: ClientSession): Promise<void> {
    await this.offices
      .updateOne(
        { _id: { $eq: officeId } },
        { $inc: { memberChangeCount: 1 } },
        { timestamps: false, session },
      )
      .exec();
  }

  /**
   * AR-12, BR-011-43: an office as the operator's command shows it. There is no context: the platform's
   * operator is nobody in the office, whose id comes from a stored membership.
   */
  async forOperatorAcrossOwners(officeId: string): Promise<OfficeForOperator | null> {
    const office = await this.offices
      .findOne({ _id: { $eq: officeId } }, FOR_OPERATOR)
      .lean()
      .exec();
    return office && toOfficeForOperator(office);
  }

  /**
   * AR-12, ADR-006, BR-011-43: the same turn as `takeMemberTurn`, for that command. It answers the office
   * as it was just before, in the same operation: nobody changes its members after that. Null, and no
   * turn, when it is gone.
   */
  async takeMemberTurnForOperatorAcrossOwners(
    officeId: string,
    session: ClientSession,
  ): Promise<OfficeForOperator | null> {
    const office = await this.offices
      .findOneAndUpdate(
        { _id: { $eq: officeId } },
        { $inc: { memberChangeCount: 1 } },
        { projection: FOR_OPERATOR, returnDocument: 'before', timestamps: false, session },
      )
      .lean()
      .exec();
    return office && toOfficeForOperator(office);
  }

  /**
   * AR-12, BR-011-39, BR-011-38: the owner's new request, in place of the last one, in an office the
   * account conducts, read-only or not. This method and the next two run inside the transaction that
   * took the office's turn and decided on what is stored.
   */
  putOwnerRequestEvenReadOnly(
    ctx: AccessContext,
    officeId: string,
    request: Omit<OwnerRequest, 'declinedAt'>,
    session: ClientSession,
  ): Promise<void> {
    const ownerRequest = {
      ...request,
      to: new Types.ObjectId(request.to),
      by: new Types.ObjectId(request.by),
    };
    return this.changeOwnerRequest(ctx, officeId, { $set: { ownerRequest } }, session);
  }

  /** The same, for the answer of the colleague who does not want the office. */
  declineOwnerRequestEvenReadOnly(
    ctx: AccessContext,
    officeId: string,
    at: Date,
    session: ClientSession,
  ): Promise<void> {
    const update = { $set: { 'ownerRequest.declinedAt': at } };
    return this.changeOwnerRequest(ctx, officeId, update, session);
  }

  /** The same, for a request that was cancelled, or whose end the owner has seen. */
  dropOwnerRequestEvenReadOnly(
    ctx: AccessContext,
    officeId: string,
    session: ClientSession,
  ): Promise<void> {
    return this.changeOwnerRequest(ctx, officeId, { $unset: { ownerRequest: 1 } }, session);
  }

  private async changeOwnerRequest(
    ctx: AccessContext,
    officeId: string,
    update: UpdateQuery<OfficeEntity>,
    session: ClientSession,
  ): Promise<void> {
    await this.offices
      .updateOne(this.readable(ctx, { _id: { $eq: officeId } }), update, {
        runValidators: true,
        session,
      })
      .exec();
  }

  /**
   * AR-12, BR-011-39: drops the request, however it stands, when it was made by or to this member, who
   * is no longer in the office. For a removal, a leaving and the closure of an account.
   */
  async dropOwnerRequestOfMemberAcrossOwners(
    officeId: string,
    memberId: string,
    session: ClientSession,
  ): Promise<void> {
    await this.offices
      .updateOne(
        {
          _id: { $eq: officeId },
          $or: [{ 'ownerRequest.to': { $eq: memberId } }, { 'ownerRequest.by': { $eq: memberId } }],
        },
        { $unset: { ownerRequest: 1 } },
        { session },
      )
      .exec();
  }

  /**
   * AR-12, BR-011-07, BR-011-39, BR-011-43: who passed the ownership to whom, and when. `from` is null
   * when the office had no owner; `by` is the member who asked, or OPERATOR. The request, if any, goes:
   * it was the former owner's. For `OfficeOwnerChange` only.
   */
  async recordOwnerChangeAcrossOwners(
    officeId: string,
    change: { from: string | null; to: string; by: string; at: Date },
    session: ClientSession,
  ): Promise<void> {
    const { from, to, by, at } = change;
    const entry: OwnerChangeEntity = {
      ...(from === null ? {} : { from: new Types.ObjectId(from) }),
      to: new Types.ObjectId(to),
      ...(by === OPERATOR ? { byOperator: true } : { by: new Types.ObjectId(by) }),
      at,
    };
    await this.offices
      .updateOne(
        { _id: { $eq: officeId } },
        { $push: { ownerChanges: entry }, $unset: { ownerRequest: 1 } },
        { runValidators: true, session },
      )
      .exec();
  }

  /**
   * AR-12: the names of these offices, by id, for the account whose memberships named them. Only the
   * names are read (see `nameOf`).
   */
  async namesAcrossOwners(officeIds: readonly string[]): Promise<Map<string, string>> {
    const offices = await this.offices
      .find({ _id: serverOperators({ $in: [...officeIds] }) }, { name: 1 })
      .lean()
      .exec();
    return new Map(offices.map((office) => [office._id.toHexString(), office.name]));
  }
}

function toOfficeForOperator(
  office: Pick<OfficeRecord, '_id' | 'name' | 'ownerRequest' | 'memberChangeCount'>,
): OfficeForOperator {
  return {
    id: office._id.toHexString(),
    name: office.name,
    ownerRequest: toOwnerRequest(office.ownerRequest),
    memberChangeCount: office.memberChangeCount,
  };
}

function toOwnerRequest(stored: OwnerRequestEntity | undefined): OwnerRequest | null {
  if (!stored) return null;
  return {
    to: stored.to.toHexString(),
    by: stored.by.toHexString(),
    askedAt: stored.askedAt,
    until: stored.until,
    declinedAt: stored.declinedAt ?? null,
  };
}
