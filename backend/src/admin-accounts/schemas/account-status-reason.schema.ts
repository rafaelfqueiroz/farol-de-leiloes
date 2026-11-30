import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import { markIsolation } from '../../access/isolation-mark.js';

/**
 * SPEC-009 BR-009-15, BR-009-17, SPEC-010 BR-010-15 (question Q7 of #9): the FREE TEXT of one history
 * entry, the reason of a deactivation or the note of a reactivation. It lives apart from
 * `accountStatusEvents` so that the history stays insert-only (AR-30) while the text, which an admin
 * typed about a person, is DELETED when that account is purged. The event keeps `hasReason`, so an
 * entry whose text is gone is told from one that never had any.
 *
 * Written in the same transaction as its event, never edited (the middleware below refuses it), and
 * deleted only by the purge of the account it is about (AccountStatusReasonsRepository
 * `purgeAccountByJob`). `userId` is the account the change was made TO, never the admin: purging an
 * admin leaves what they wrote about other accounts.
 */
@Schema({ collection: 'accountStatusReasons' })
export class AccountStatusReasonEntity {
  /** The history entry this text belongs to: at most one text per entry. */
  @Prop({ required: true, type: MongooseSchema.Types.ObjectId })
  eventId!: Types.ObjectId;

  /** The account the change was made to; what the purge deletes by. */
  @Prop({ required: true, type: MongooseSchema.Types.ObjectId })
  userId!: Types.ObjectId;

  /** SC-15: free text about a person. Never logged. */
  @Prop({ required: true, type: String })
  text!: string;
}

export type AccountStatusReasonDocument = HydratedDocument<AccountStatusReasonEntity>;

export const AccountStatusReasonSchema = SchemaFactory.createForClass(AccountStatusReasonEntity);

// AR-27: one text per entry, and "the texts of this account" (the history read and the purge). Built in
// production by migration 0014-account-status-events-indexes (AR-29); the unit spec holds them equal.
AccountStatusReasonSchema.index({ eventId: 1 }, { unique: true });
AccountStatusReasonSchema.index({ userId: 1 });

/** The operations that would edit a stored text. All refused; deleting is the purge's. */
export const ACCOUNT_STATUS_REASON_FORBIDDEN_QUERIES = [
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'findOneAndReplace',
  'replaceOne',
] as const;

const neverEdited = (): never => {
  throw new Error('accountStatusReasons is never edited (SPEC-009 BR-009-17, AR-30)');
};
AccountStatusReasonSchema.pre([...ACCOUNT_STATUS_REASON_FORBIDDEN_QUERIES], neverEdited);
AccountStatusReasonSchema.pre('bulkWrite', neverEdited);
AccountStatusReasonSchema.pre('save', function (this: AccountStatusReasonDocument) {
  if (!this.isNew) neverEdited();
});

// AR-16: no owner path and not listed through an account's own routes: the platform's record of what
// an admin wrote about an account, read on the admin's account record and deleted with the account's
// purge (privacy provider `accountStatusReasons`). Inventoried in SECURITY.md §9.
markIsolation(AccountStatusReasonSchema, {
  kind: 'internal',
  reason:
    'The free-text reason of an account status change (SPEC-009 BR-009-17): written with its history entry, read only on the admin account record, never listed through an account’s own routes, deleted when that account is purged (BR-010-15)',
});
