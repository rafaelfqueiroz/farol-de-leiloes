// SPEC-011 / AR-08, AR-12: the only file that touches the `offices` model. A request reads its own
// office through OwnerScopedRepository; the two methods below have no member's request to take the
// office from, and are listed in ARCHITECTURE §4.
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { type ClientSession, type Model, Types } from 'mongoose';
import { OwnerScopedRepository } from '../access/owner-scoped.repository.js';
import { serverOperators } from '../common/mongo/query-safety.js';
import { OfficeEntity } from './schemas/office.schema.js';

export interface OfficeRecord {
  _id: Types.ObjectId;
  ownerType: 'office';
  ownerId: Types.ObjectId;
  name: string;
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

  /** AR-12: the names of these offices, by id, for the account whose memberships named them. */
  async namesAcrossOwners(officeIds: readonly string[]): Promise<Map<string, string>> {
    const offices = await this.findAcrossOwnersForJob({
      _id: serverOperators({ $in: [...officeIds] }),
    });
    return new Map(offices.map((office) => [office._id.toHexString(), office.name]));
  }
}
