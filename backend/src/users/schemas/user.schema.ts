import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Schema as MongooseSchema, Types } from 'mongoose';
import { ACCOUNT_STATUSES, type AccountStatus, type UserAccount } from '../user-account.js';
import { markIsolation } from '../../access/isolation-mark.js';
import type { AccountEmailEntry } from '../domain/account-email-limit.js';

export type UserDocument = UserEntity & Document;

// BR-001-22, SC-04: one entry of an e-mail limit (domain/account-email-limit.ts).
const AccountEmailEntrySchema = new MongooseSchema<AccountEmailEntry>(
  {
    at: { type: Date, required: true },
    waitReleased: { type: Boolean, required: true },
  },
  { _id: false },
);

@Schema({ collection: 'users', timestamps: true })
export class UserEntity extends Document implements UserAccount {
  override _id!: Types.ObjectId;

  // Supplied by timestamps: true; part of the public UsersService account contract (AR-09).
  createdAt!: Date;
  updatedAt!: Date;

  @Prop({ required: true, unique: true, lowercase: true, trim: true })
  email!: string;

  @Prop({ required: false }) // Optional for Google OAuth users
  password?: string;

  @Prop({ required: true })
  name!: string;

  @Prop({ required: false, unique: true, sparse: true })
  googleId?: string;

  @Prop({ type: [String], required: true, enum: ['local', 'google'], default: ['local'] })
  providers!: string[];

  @Prop({ required: false, default: false })
  emailVerified!: boolean;

  // BR-001-16: a deactivated or closed account cannot sign in and its sessions are refused. Written
  // only by named internal methods (SPEC-009 / SPEC-010), never from a request (BR-001-30). A
  // document without it is active (AR-28: readers accept both shapes; migration 0003 backfills).
  @Prop({ type: String, required: true, enum: ACCOUNT_STATUSES, default: 'active' })
  status!: AccountStatus;

  // DL-001-02: bumped in the same atomic update that takes over an unconfirmed account at Google
  // link, so sessions issued for the old credential are refused. Server-written only (BR-001-30).
  @Prop({ type: Number, required: false, default: 0, min: 0 })
  credentialVersion?: number;

  // SPEC-009 BR-009-19: a CONFLICT MARKER, not a record of what the admin did. A transaction that
  // relies on this account staying an active admin writes it, so that a concurrent change of this
  // account conflicts: the admin's own status changes (UsersService.recordAdminAction) and another
  // admin closing their account or losing the capability (ensureAnotherActiveAdmin). No request
  // reaches it (BR-001-30). A number, no personal content.
  @Prop({ type: Number, required: false, min: 0 })
  adminActionCount?: number;

  // SPEC-010 BR-010-27: when the account first answered the one-time WhatsApp consent request
  // (granted, declined or withdrawn; the answers themselves are in `whatsappConsents`). Set by the
  // privacy routes only (BR-001-30): sign-up records no answer while the WhatsApp channel does not
  // exist, and no screen asks. An instant, no personal content; inventoried in SECURITY.md §9.
  // Answers recorded before the channel do not count (BR-010-27, BR-025-02). SPEC-025 must change
  // this: the date is set once, so whoever already answered would never be asked again.
  @Prop({ type: Date, required: false })
  whatsappPromptAnsweredAt?: Date;

  // SPEC-010 BR-010-03, BR-010-27 / DL-001-02: set, in the same atomic update that takes over an
  // unconfirmed account at Google link, to the instant of the takeover. The acceptances and WhatsApp
  // answers written before it were made by whoever registered the address and never proved owning
  // it, so they are not the owner's: every consent row carries the `consentResetAt` in force when it
  // was written and only rows of the account's current value count. Absent = never reset. Server
  // written only (BR-001-30); an instant, no personal content, inventoried in SECURITY.md §9.
  @Prop({ type: Date, required: false })
  consentResetAt?: Date;

  // SPEC-001 DL-001-02: set, in the same atomic update as the takeover, until the account's data
  // exports are cancelled and its notification preferences reset (AccountTakeoverCleanup). While it
  // is there no session is issued. Server-written only; a flag, inventoried in SECURITY.md §9.
  @Prop({ type: Boolean, required: false })
  takeoverCleanupDue?: boolean;

  // SPEC-001 DL-001-02: a CONFLICT MARKER. A transaction that writes the account's data under the
  // credential version of a session writes it (UsersService.holdCredentialVersion), so that it and a
  // concurrent credential change cannot both commit unseen. A number, no personal content.
  @Prop({ type: Number, required: false, min: 0 })
  sessionWriteCount?: number;

  // SPEC-011, BR-002-21: a CONFLICT MARKER. Every transaction that gives the account a relationship
  // (an office membership; later a client link) writes it, so that it and a concurrent grant of the
  // admin capability, deactivation or closure cannot both commit unseen
  // (UsersService.recordRelationshipChange, which `OfficeMembershipsStore.join` calls). Server-written
  // only; a number, no personal content.
  @Prop({ type: Number, required: false, min: 0 })
  relationshipChangeCount?: number;

  // SPEC-010 BR-010-14: the instant the account was closed (from the injected Clock). Written in the
  // same single conditional update that sets `status: 'closed'` (UsersService.closeAccount), never
  // from a request; absent on every other account. Starts the 30-day purge window (BR-010-15). An
  // instant, no personal content; inventoried in SECURITY.md §9.
  @Prop({ type: Date, required: false })
  closedAt?: Date;

  // SPEC-010 BR-010-15: the instant the purge job removed the personal data of the closed account
  // (the tombstone: name, phone, sign-in methods and legacy fields gone, email replaced). Absent
  // until then; a purged account is never picked up again. Server-written only.
  @Prop({ type: Date, required: false })
  purgedAt?: Date;

  // SPEC-010 BR-010-15: the claim a purge worker holds on this closed account while it works, a
  // random token and its expiry (a lease): the tombstone write is conditional on the token, so two
  // workers never both finish one account and a crashed worker's claim just expires. Both are
  // removed by the tombstone. Server-written only; random and an instant, no personal content.
  @Prop({ type: String, required: false })
  purgeClaimToken?: string;

  @Prop({ type: Date, required: false })
  purgeClaimUntil?: Date;

  // SPEC-010 BR-010-15: durable fairness of the purge. Stamped in the same conditional update as the
  // claim, at every attempt: the instant of the last one and how many there were. The job takes the
  // never-attempted accounts first, then the longest-waiting attempt, so an account whose purge keeps
  // failing goes to the back of the queue and can never starve a healthy one, run after run. Removed
  // by the tombstone. Server-written only; instants and a count, no personal content.
  @Prop({ type: Date, required: false })
  lastPurgeAttemptAt?: Date;

  @Prop({ type: Number, required: false, min: 0 })
  purgeAttempts?: number;

  // SPEC-010 BR-010-15: the residue sweep. The tombstone sets `residueSweepDueAt` (one day after
  // `purgedAt`); the sweep re-runs the providers' purge for the account once, then replaces it by
  // `residueSweptAt`. It catches a record an in-flight request (authenticated before the closure)
  // wrote after the purge. A failing sweep moves the due instant a day on. Server-written only;
  // instants, no personal content.
  @Prop({ type: Date, required: false })
  residueSweepDueAt?: Date;

  @Prop({ type: Date, required: false })
  residueSweptAt?: Date;

  // BR-001-21, BR-001-22: the recovery e-mails of the last hour, at most 5, so that they are limited
  // per account (UsersService.claimAccountEmail). `select: false`: no read of the account carries
  // it unless it asks. No default: absent until the first one. Older entries are dropped at the next
  // claim, and the purge removes the field. Instants only; inventoried in SECURITY.md §9.
  @Prop({ type: [AccountEmailEntrySchema], required: false, default: undefined, select: false })
  recoveryEmailSentAt?: AccountEmailEntry[];

  // SC-04, BR-001-06: the confirmation e-mail resends of the last hour, at most 5: the same limit
  // with an allowance of its own, and the same handling as `recoveryEmailSentAt` above. The sign-up
  // e-mail is not one of them.
  @Prop({ type: [AccountEmailEntrySchema], required: false, default: undefined, select: false })
  confirmationEmailSentAt?: AccountEmailEntry[];

  // SPEC-002 DL-002-05 / BR-002-21 / BR-002-23: the platform-operation capability. Written only by
  // the grant-admin script (UsersService.setAdminCapability), never from a request (BR-001-30);
  // read fresh on every request (BR-002-15). A document without it is not an admin (AR-28).
  @Prop({ type: Boolean, required: false, default: false })
  isAdmin?: boolean;

  // The old per-person plan (BR-012-06: a plan is an office's), still stored on older accounts. Only
  // the export shows these (BR-010-08), and the purge erases the status and both Stripe ids, not
  // `role`, which grants nothing (BR-010-15, BR-002-23). Declared until the contract migration
  // removes the values (AR-28), because Mongoose silently drops the unset of a path its schema does
  // not know.
  @Prop({ type: String, required: false })
  role?: string;

  @Prop({ type: String, required: false })
  subscriptionStatus?: string | null;

  @Prop({ type: String, required: false })
  stripeCustomerId?: string;

  @Prop({ type: String, required: false })
  stripeSubscriptionId?: string;

  // Profile fields
  @Prop({ required: false })
  phone?: string;
}

export const UserSchema = SchemaFactory.createForClass(UserEntity);

// AR-16 / TS-14: the isolation class of this collection.
markIsolation(UserSchema, {
  kind: 'internal',
  reason:
    "The account itself: read by the authenticated account's own id (JwtStrategy, /auth/me, profile) and by operations code; never listed per owner",
});

// email and googleId are indexed by their `unique` @Prop options; declaring them
// again here makes Mongoose 9 warn about duplicate indexes (TESTING §2: stray output is a defect).
// SPEC-010 AR-27: the purge job's scan (closed accounts, oldest closure first) and its alert count.
// Built in production by migration 0009-privacy-rights-indexes (AR-29); the unit spec holds them equal.
UserSchema.index({ status: 1, closedAt: 1 });
// ... and its fair order: never-attempted first, then the least recently attempted, then the fewest attempts, then the oldest
// closure (BR-010-15). The residue sweep's scan runs on a sparse index: only accounts still waiting
// for it carry the field.
UserSchema.index({ status: 1, lastPurgeAttemptAt: 1, purgeAttempts: 1, closedAt: 1 });
UserSchema.index({ residueSweepDueAt: 1 }, { sparse: true });
