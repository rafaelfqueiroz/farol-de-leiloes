// SPEC-010 BR-010-03 / AR-30: the acceptance and consent records are proof, so they are insert-only.
// The repositories expose no update or delete; this is the defence behind them (the same pattern as
// the admin access log): even code that reached the model could not change a row through Mongoose.
//
// One exception, opted into per schema (BR-010-01): the rows of a sign-up that never completed prove
// nothing about anybody and are deleted with its account. Only a `deleteMany` carrying
// UNFINISHED_SIGNUP_DELETE passes; an edit is never allowed.
import type { Query, Schema } from 'mongoose';

/** The operations that would edit or delete a row. All refused. */
export const INSERT_ONLY_FORBIDDEN_QUERIES = [
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'findOneAndReplace',
  'findOneAndDelete',
  'replaceOne',
  'deleteOne',
  'deleteMany',
] as const;

/** The query option that lets a `deleteMany` through, on a schema that opts in. */
export const UNFINISHED_SIGNUP_DELETE = 'deleteOfRemovedSignup';

export interface InsertOnlyOptions {
  /** Lets a `deleteMany` with UNFINISHED_SIGNUP_DELETE through. */
  readonly allowUnfinishedSignupDelete?: boolean;
}

export function makeInsertOnly(
  schema: Schema,
  collection: string,
  { allowUnfinishedSignupDelete = false }: InsertOnlyOptions = {},
): void {
  const refuse = (): never => {
    throw new Error(`${collection} is insert-only (SPEC-010 BR-010-03, AR-30)`);
  };
  schema.pre(
    INSERT_ONLY_FORBIDDEN_QUERIES.filter((operation) => operation !== 'deleteMany'),
    refuse,
  );
  schema.pre('deleteMany', function (this: Query<unknown, unknown>) {
    const removedSignup =
      (this.getOptions() as Record<string, unknown>)[UNFINISHED_SIGNUP_DELETE] === true;
    if (!(allowUnfinishedSignupDelete && removedSignup)) refuse();
  });
  schema.pre('bulkWrite', refuse);
  schema.pre('save', function (this: { isNew: boolean }) {
    if (!this.isNew) refuse();
  });
}
