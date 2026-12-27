// SPEC-011 / AR-08, AR-12: the only file that touches the `offices` model. A request reads and renames
// its own office through OwnerScopedRepository. The methods that do not take the office from a
// writable context are listed in ARCHITECTURE §4.
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { type ClientSession, type Model, Types } from 'mongoose';
import type { AccessContext } from '../access/access-context.js';
import { OwnerScopedRepository } from '../access/owner-scoped.repository.js';
import { DomainError } from '../common/errors/domain-error.js';
import { serverOperators } from '../common/mongo/query-safety.js';
import { OfficeEntity, type OfficeRenameEntity } from './schemas/office.schema.js';

export interface OfficeRecord {
  _id: Types.ObjectId;
  ownerType: 'office';
  ownerId: Types.ObjectId;
  name: string;
  renames: OfficeRenameEntity[];
  subscriptionRef: string;
  memberChangeCount: number;
}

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
   * The name of an office the account conducts, or null. Only the name is read: `renames` grows with
   * the office's life and no reader needs it.
   */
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
