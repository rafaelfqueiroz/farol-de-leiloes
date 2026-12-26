// SPEC-005: the validation pieces of the search's filters, in ONE place. The search query
// (auction-query.dto.ts) and the saved filters (saved-filters/dto/filter-data.dto.ts, SPEC-007) both
// take the same filter set, so a bound, a pattern or an enum changed here changes both: a saved
// filter can never hold a value the search would refuse (and so never drift from it).
import { Transform, type TransformFnParams } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsNotEmpty,
  IsString,
  MaxLength,
  registerDecorator,
  type ValidationArguments,
} from 'class-validator';
import { Decimal } from '../../common/money/money.js';
import { toCaixaText } from '../../common/text/caixa-text.js';
import { MAX_LIST_VALUES, MAX_TEXT_LENGTH } from '../domain/search.js';

// AR-34: the bounds live in domain/search.ts, which the digest's search address reads too.
export { MAX_LIST_VALUES, MAX_TEXT_LENGTH };

/** 0..100 with at most two places: the discount as the API shows it. */
export const DISCOUNT_PATTERN = /^(100(\.0{1,2})?|\d{1,2}(\.\d{1,2})?)$/;

/**
 * Every text of the list must have something in Caixa's form: a blank text, or one made of accents
 * only, matches the properties stored with no value, and a person asking for it means nothing.
 */
function HasCaixaText(): PropertyDecorator {
  return (target: object, propertyKey: string | symbol) =>
    registerDecorator({
      name: 'hasCaixaText',
      target: target.constructor,
      propertyName: String(propertyKey),
      validator: {
        validate: (value: unknown) =>
          Array.isArray(value) &&
          value.every((item) => typeof item === 'string' && toCaixaText(item) !== ''),
        defaultMessage: () => '$property must not hold a blank text',
      },
    });
}

/**
 * SC-10 / BR-007-10: a text of a saved filter holds no comma. The search splits list values on
 * commas (auction-query.dto.ts), so a saved `A,B` would be searched as two values and never
 * reapply what was saved. Only the saved filter's body takes it: the query has already split.
 */
export function NoComma(): PropertyDecorator {
  return (target: object, propertyKey: string | symbol) =>
    registerDecorator({
      name: 'noComma',
      target: target.constructor,
      propertyName: String(propertyKey),
      validator: {
        validate: (value: unknown) =>
          Array.isArray(value) &&
          value.every((item) => typeof item !== 'string' || !item.includes(',')),
        defaultMessage: () => '$property must not hold a text with a comma',
      },
    });
}

/** BR-005-10: the minimum price may not pass the maximum; reported on `minPrice`. */
export function NotAboveMaxPrice(): PropertyDecorator {
  return (target: object, propertyKey: string | symbol) =>
    registerDecorator({
      name: 'notAboveMaxPrice',
      target: target.constructor,
      propertyName: String(propertyKey),
      validator: {
        validate: (value: unknown, args?: ValidationArguments) => {
          const max = (args?.object as { maxPrice?: unknown } | undefined)?.maxPrice;
          if (!(value instanceof Decimal) || !(max instanceof Decimal)) return true;
          return value.lte(max);
        },
        defaultMessage: () => '$property must not be above maxPrice',
      },
    });
}

/**
 * The list of texts every multi-value filter shares: capped, each text non-empty and bounded. The
 * query string adds its own transform in front (a repeated or comma-separated key becomes a list);
 * a JSON body already carries a real array and takes the rules as they are.
 */
export const textListRules = (): PropertyDecorator[] => [
  IsArray(),
  ArrayMaxSize(MAX_LIST_VALUES),
  IsString({ each: true }),
  IsNotEmpty({ each: true }),
  HasCaixaText(),
  MaxLength(MAX_TEXT_LENGTH, { each: true }),
];

/** A list of members of an enum: capped, every value one of the enum's (the query adds its transform). */
export const enumListRules = (values: object): PropertyDecorator[] => [
  IsArray(),
  ArrayMaxSize(MAX_LIST_VALUES),
  IsEnum(values, { each: true }),
];

export function apply(decorators: PropertyDecorator[]): PropertyDecorator {
  return (target, key) => decorators.forEach((decorator) => decorator(target, key));
}

/**
 * BR-005-10: a minimum discount as a decimal string, 0 to 100 with at most two places. It becomes
 * a Decimal at the edge, never a float; a number, an array or an object is refused.
 */
export function IsDiscountString(): PropertyDecorator {
  return (target: object, propertyKey: string | symbol) => {
    Transform(({ value }: TransformFnParams) =>
      typeof value === 'string' && DISCOUNT_PATTERN.test(value) ? new Decimal(value) : value,
    )(target, propertyKey);
    registerDecorator({
      name: 'isDiscountString',
      target: target.constructor,
      propertyName: String(propertyKey),
      validator: {
        // `instanceof`: only the transform above makes a Decimal, and only from the pattern.
        validate: (value: unknown) => value instanceof Decimal,
        defaultMessage: () =>
          '$property must be a percentage from 0 to 100 with at most 2 decimals',
      },
    });
  };
}
