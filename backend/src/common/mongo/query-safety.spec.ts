import mongoose, { Types } from 'mongoose';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyMongooseDefaults, decimalFilter, serverOperators } from './query-safety.js';
import { DomainError } from '../errors/domain-error.js';
import { Decimal } from '../money/money.js';

describe('applyMongooseDefaults', () => {
  afterEach(() => {
    mongoose.set('sanitizeFilter', false);
    mongoose.set('strictQuery', false);
  });

  it('SC-10: turns sanitizeFilter and strictQuery on for every model', () => {
    mongoose.set('sanitizeFilter', false);
    mongoose.set('strictQuery', false);

    applyMongooseDefaults();

    expect(mongoose.get('sanitizeFilter')).toBe(true);
    expect(mongoose.get('strictQuery')).toBe('throw');
  });
});

describe('SC-10: unknown filter paths fail closed', () => {
  const model = mongoose.model('StrictQueryRegression', new mongoose.Schema({ code: String }));

  beforeEach(() => applyMongooseDefaults());
  afterEach(() => {
    mongoose.set('sanitizeFilter', false);
    mongoose.set('strictQuery', false);
  });

  it.each(['find', 'deleteOne', 'deleteMany', 'updateMany'])(
    'refuses %s rather than dropping an unknown predicate',
    (operation) => {
      const filters: Record<string, unknown>[] = [
        { ownerId: 'missing-schema-owner' },
        { $or: [{ missingImage: 'asset' }] },
      ];
      for (const filter of filters) {
        const query =
          operation === 'updateMany'
            ? model.updateMany(filter, { $set: { code: 'changed' } })
            : operation === 'deleteOne'
              ? model.deleteOne(filter)
              : operation === 'deleteMany'
                ? model.deleteMany(filter)
                : model.find(filter);
        // Real Mongoose casting reproduces the reviewed widening before any database operation.
        expect(() => query.cast(model)).toThrow(mongoose.Error.StrictModeError);
      }
    },
  );

  it('preserves a valid server-built filter instead of widening it', () => {
    const query = model.find({ $or: [{ code: { $eq: 'A1' } }] });
    expect(query.cast(model)).toEqual({ $or: [{ code: { $eq: 'A1' } }] });
  });
});

// SC-10, GHSA-25v4-hrwm-qj9f: MongoDB's internal match expressions turn a request-shaped filter
// (`findOne(req.body)`) into a $ne / $regex oracle. On mongoose 9.12.2 the cast passes unknown
// top-level operators through without the strictQuery check, so sanitizeFilter is the only guard;
// these specs pin it at cast time, with no database (the integration spec runs it end to end).
describe('SC-10: internal top-level operators are refused by sanitizeFilter (GHSA-25v4-hrwm-qj9f)', () => {
  const model = mongoose.model(
    'InternalOperatorRegression',
    new mongoose.Schema({ email: String, password: String }),
  );
  // `_castConditions` is the step every query runs before it reaches the driver: sanitizeFilter,
  // then the schema cast. It is private in Mongoose's types, hence the narrow cast.
  const castConditions = (filter: Record<string, unknown>) => () =>
    (model.find(filter) as unknown as { _castConditions(): void })._castConditions();
  const ORACLE = [{ password: { $regex: '^h' } }, { $alwaysFalse: 1 }];

  beforeEach(() => applyMongooseDefaults());
  afterEach(() => {
    mongoose.set('sanitizeFilter', false);
    mongoose.set('strictQuery', false);
  });

  it.each([
    ['at the top level', { email: 'a@example.test', $_internalSchemaXor: ORACLE }],
    ['inside $and', { $and: [{ email: 'a@example.test' }, { $_internalSchemaXor: ORACLE }] }],
    ['inside $or', { $or: [{ $_internalSchemaXor: ORACLE }] }],
    ['inside $nor', { email: 'a@example.test', $nor: [{ $_internalSchemaXor: ORACLE }] }],
  ])('refuses $_internalSchemaXor %s', (_label, filter) => {
    expect(castConditions(filter)).toThrow(
      /\$_internalSchemaXor is not allowed with sanitizeFilter/,
    );
  });

  it('strictQuery alone lets a top-level operator through but still refuses an unknown path', () => {
    // Why sanitizeFilter is the only guard: `Query.cast` is the strictQuery step alone (no
    // sanitizeFilter, which only `_castConditions` runs). strictQuery: 'throw' passes the operator
    // untouched to the driver, while an unknown path is still a StrictModeError.
    expect(model.find({ $_internalSchemaXor: ORACLE }).cast(model)).toEqual({
      $_internalSchemaXor: ORACLE,
    });
    expect(() => model.find({ nope: 1 }).cast(model)).toThrow(mongoose.Error.StrictModeError);
  });
});

describe('serverOperators', () => {
  it('SC-10: marks the operators as server-built and returns the same object', () => {
    const operators = { $in: ['A1'] };

    const marked = serverOperators(operators);

    expect(marked).toBe(operators);
    expect(Object.getOwnPropertySymbols(marked)).toHaveLength(1);
  });

  it('SC-10: sanitizeFilter leaves marked operators alone and wraps unmarked ones in $eq', () => {
    const sanitize = (filter: Record<string, unknown>) =>
      mongoose.sanitizeFilter(filter) as Record<string, unknown>;

    expect(sanitize({ code: serverOperators({ $in: ['A1'] }) }).code).toEqual(
      expect.objectContaining({ $in: ['A1'] }),
    );
    expect(sanitize({ code: { $ne: null } })).toEqual({ code: { $eq: { $ne: null } } });
  });
});

describe('decimalFilter', () => {
  it('AR-17: turns a finite Decimal into the Decimal128 bound stored prices compare with', () => {
    expect(decimalFilter(new Decimal('300000.50'), 'maxPrice')).toEqual(
      Types.Decimal128.fromString('300000.5'),
    );
    expect(decimalFilter(new Decimal('0'), 'minPrice')).toEqual(Types.Decimal128.fromString('0'));
  });

  it.each([
    ['a number', 10],
    ['a string', '10'],
    ['an operator object', { $gt: 0 }],
    ['an object forged to look like a Decimal', { toStringTag: '[object Decimal]' }],
    ['NaN', new Decimal(Number.NaN)],
    ['Infinity', new Decimal(Number.POSITIVE_INFINITY)],
    ['undefined', undefined],
  ])('SC-10: refuses %s with VALIDATION_FAILED naming the field', (_label, value) => {
    expect(() => decimalFilter(value, 'minPrice')).toThrow(
      new DomainError('VALIDATION_FAILED', { fields: ['minPrice'] }),
    );
  });
});
