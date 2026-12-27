// SPEC-011 / AR-08, AR-12: the only file that touches the `officeMemberships` model. A request reads
// its own office through OwnerScopedRepository. The rest has no writable context to take the office
// from: building the context itself, joining (the person is not a member yet), an e-mail to the
// members, the purge, and ending a membership of an office that may be read-only. Those methods are
// few, named AcrossOwners, ByJob or EvenReadOnly, and listed in ARCHITECTURE §4; only
// OfficeMembershipsStore calls them.
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { type ClientSession, type Model, Types } from 'mongoose';
import { serverOperators } from '../../common/mongo/query-safety.js';
import type { AccessContext } from '../access-context.js';
import type { OfficeRole } from '../domain/personas.js';
import { OwnerScopedRepository } from '../owner-scoped.repository.js';
import {
  type MembershipEnding,
  type MembershipPeriodEntity,
  OfficeMembershipEntity,
} from './schemas/office-membership.schema.js';

export interface OfficeMembershipRecord {
  _id: Types.ObjectId;
  ownerType: 'office';
  ownerId: Types.ObjectId;
  userId: Types.ObjectId | null;
  role: OfficeRole;
  code: string;
  status: 'active' | 'ended';
  periods: MembershipPeriodEntity[];
}

@Injectable()
export class OfficeMembershipsRepository extends OwnerScopedRepository<OfficeMembershipRecord> {
  private readonly memberships: Model<OfficeMembershipEntity>;

  constructor(@InjectModel(OfficeMembershipEntity.name) model: Model<OfficeMembershipEntity>) {
    super(model as unknown as Model<OfficeMembershipRecord>);
    this.memberships = model;
  }

  /**
   * AR-12: the person's ended row of this office opens again and keeps its code, or a new row is
   * made with `code`. An account that is already a member, of this office or of another one, and a
   * second owner are refused by the unique indexes (E11000), which aborts the transaction.
   */
  async joinAcrossOwners(
    join: { officeId: string; accountId: string; role: OfficeRole; code: string; at: Date },
    session: ClientSession,
  ): Promise<OfficeMembershipRecord> {
    const { officeId, accountId, role, code, at } = join;
    const reopened = await this.memberships
      .findOneAndUpdate(
        {
          ownerType: { $eq: 'office' },
          ownerId: { $eq: officeId },
          userId: { $eq: accountId },
          status: { $eq: 'ended' },
        },
        { $set: { status: 'active', role }, $push: { periods: { joinedAt: at } } },
        { returnDocument: 'after', runValidators: true, session },
      )
      .lean<OfficeMembershipRecord>()
      .exec();
    if (reopened) return reopened;
    const [created] = await this.memberships.create(
      [
        {
          ownerType: 'office',
          ownerId: officeId,
          userId: accountId,
          role,
          code,
          status: 'active',
          periods: [{ joinedAt: at }],
        },
      ],
      { session },
    );
    if (!created) throw new Error('MongoDB created no document');
    return created.toObject() as OfficeMembershipRecord;
  }

  /**
   * AR-12, BR-011-38: ends one active membership of a plain MEMBER, in an office the account conducts,
   * read-only or not, and answers whether there was one. The owner's row never matches (BR-011-11).
   * One conditional write: of two that end the same membership, one matches. The row keeps its account
   * and its code (BR-011-07).
   */
  async endMemberEvenReadOnly(
    ctx: AccessContext,
    ending: { id: string; by: string; how: MembershipEnding; at: Date },
    session: ClientSession,
  ): Promise<boolean> {
    const result = await this.memberships
      .updateOne(
        this.readable(ctx, {
          _id: { $eq: ending.id },
          role: { $eq: 'member' },
          status: { $eq: 'active' },
        }),
        {
          $set: {
            status: 'ended',
            'periods.$[open].endedAt': ending.at,
            'periods.$[open].endedBy': new Types.ObjectId(ending.by),
            'periods.$[open].endedHow': ending.how,
          },
        },
        { arrayFilters: [{ 'open.endedAt': serverOperators({ $exists: false }) }], session },
      )
      .exec();
    return result.modifiedCount > 0;
  }

  /**
   * AR-12: the current members of one office: for the plan's e-mails, and, inside the transaction of a
   * removal or a leaving, to tell the owner why they stay.
   */
  findActiveOfOfficeAcrossOwners(
    officeId: string,
    session?: ClientSession,
  ): Promise<OfficeMembershipRecord[]> {
    return this.findAcrossOwnersForJob(
      {
        ownerType: { $eq: 'office' },
        ownerId: { $eq: officeId },
        status: { $eq: 'active' },
      },
      { session },
    );
  }

  /**
   * AR-12: the memberships of one account, in every office, oldest row first: for the context itself,
   * the export and the admin's record, and for the changes of an office, which read the caller's own
   * again inside their transaction.
   */
  findOfAccountAcrossOwners(
    accountId: string,
    { status, session }: { status?: 'active'; session?: ClientSession } = {},
  ): Promise<OfficeMembershipRecord[]> {
    return this.findAcrossOwnersForJob(
      { userId: { $eq: accountId }, ...(status ? { status: { $eq: status } } : {}) },
      { sort: { _id: 1 }, session },
    );
  }

  /**
   * AR-12, AR-31, BR-010-16: JOB ONLY. Clears the account on its rows and answers how many it
   * cleared; the rows stay. A row still active (its end was missed) ends in the SAME update, so no
   * reader ever sees an active membership of nobody. Idempotent.
   */
  async detachAccountByJob(accountId: string, at: Date): Promise<number> {
    const ended = await this.memberships
      .updateMany(
        { userId: { $eq: accountId }, status: { $eq: 'active' } },
        {
          $set: {
            userId: null,
            status: 'ended',
            'periods.$[open].endedAt': at,
            'periods.$[open].endedHow': 'account_closed',
          },
        },
        { arrayFilters: [{ 'open.endedAt': serverOperators({ $exists: false }) }] },
      )
      .exec();
    const cleared = await this.memberships
      .updateMany({ userId: { $eq: accountId } }, { $set: { userId: null } })
      .exec();
    return ended.modifiedCount + cleared.modifiedCount;
  }
}
