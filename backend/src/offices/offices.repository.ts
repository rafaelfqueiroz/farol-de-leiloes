// SPEC-011 / AR-08, AR-12: the only file that touches the `offices` model. A request reads and renames
// its own office through OwnerScopedRepository. The methods that do not take the office from a
// writable context are listed in ARCHITECTURE §4.
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { type ClientSession, type Model, Types } from 'mongoose';
import type { AccessContext } from '../access/access-context.js';
import { OwnerScopedRepository } from '../access/owner-scoped.repository.js';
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
   * also asked when the name is the same. Run it in a transaction: `renames` is read, then written.
   */
  async rename(
    ctx: AccessContext,
    officeId: string,
    rename: { name: string; by: string; at: Date },
    session: ClientSession,
  ): Promise<void> {
    const [office] = await this.find(ctx, { _id: { $eq: officeId } }, { session });
    const writable = ctx.canWriteOwner({ ownerType: 'office', ownerId: officeId });
    if (writable && office?.name === rename.name) return;
    const renames = [
      ...(office?.renames ?? []),
      { by: new Types.ObjectId(rename.by), at: rename.at },
    ];
    await this.updateById(ctx, officeId, { name: rename.name, renames }, { session });
  }

  /**
   * AR-12, ADR-006: the first write of every transaction that changes who is in the office. Two such
   * transactions conflict here, so the second starts again and reads what the first one left. It works
   * in a read-only office too, whose owner still manages the members (BR-011-38).
   */
  async takeMemberTurn(
    ctx: AccessContext,
    officeId: string,
    session: ClientSession,
  ): Promise<void> {
    await this.offices
      .updateOne(
        this.readable(ctx, { _id: { $eq: officeId } }),
        { $inc: { memberChangeCount: 1 } },
        { timestamps: false, session },
      )
      .exec();
  }

  /** AR-12: the names of these offices, by id, for the account whose memberships named them. */
  async namesAcrossOwners(officeIds: readonly string[]): Promise<Map<string, string>> {
    const offices = await this.findAcrossOwnersForJob({
      _id: serverOperators({ $in: [...officeIds] }),
    });
    return new Map(offices.map((office) => [office._id.toHexString(), office.name]));
  }
}
