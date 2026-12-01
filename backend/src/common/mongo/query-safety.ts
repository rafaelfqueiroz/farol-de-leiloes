import mongoose, { type Types } from 'mongoose';
import { DomainError } from '../errors/domain-error.js';
import { toDecimal128 } from '../money/decimal128.js';
import { Decimal } from '../money/money.js';

/**
 * SC-10: request values never become MongoDB operators. With `sanitizeFilter` on, Mongoose wraps
 * any filter value that has `$` keys in `$eq`, so `{ code: { $ne: null } }` built from a request
 * matches only a literal object, never "every document". Called once, before the connection is
 * used (`AppModule`); integration specs call it too, so they run against the production setting.
 */
export function applyMongooseDefaults(): void {
  mongoose.set('sanitizeFilter', true);
  // SC-10 / AR-12: unknown schema paths must fail closed, never disappear from an owner filter.
  mongoose.set('strictQuery', 'throw');
}

/**
 * Marks operators the SERVER wrote (`$in`, `$gte`, `$exists`, ...) as exempt from `sanitizeFilter`
 * (SC-10). Wrap only an object literal whose operands are server-built or already validated
 * (AR-34); never a value that came from a request, because the mark is exactly what makes
 * Mongoose read its `$` keys as operators.
 */
export function serverOperators<T extends object>(operators: T): T {
  return mongoose.trusted(operators);
}

/**
 * SC-10 / AR-17: a money bound for a range filter, as the Decimal128 the stored prices are
 * compared with. Only a finite Decimal instance (the DTO's IsMoneyString output; never a forged
 * `toStringTag` object, which `Decimal.isDecimal` would accept) passes; a number, a string
 * or an operator object is a refused request, never a query.
 */
export function decimalFilter(value: unknown, field: string): Types.Decimal128 {
  if (!(value instanceof Decimal) || !value.isFinite()) {
    throw new DomainError('VALIDATION_FAILED', { fields: [field] });
  }
  return toDecimal128(value);
}

/** SC-10: a value from a request that must be text. Anything else is a refused request, never a query. */
export function stringOf(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    throw new DomainError('VALIDATION_FAILED', { fields: [field] });
  }
  return value;
}

/** SC-10: a list of texts; every element is checked, so no object slips in through a list. */
export function stringsOf(value: unknown, field: string): string[] {
  if (!Array.isArray(value)) throw new DomainError('VALIDATION_FAILED', { fields: [field] });
  return value.map((item) => stringOf(item, field));
}
