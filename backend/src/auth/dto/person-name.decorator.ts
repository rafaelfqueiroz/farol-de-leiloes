import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsString, registerDecorator } from 'class-validator';
import { isOneLine } from '../../common/text/single-line.js';
import {
  hasVisibleCharacter,
  isWithinNameLimit,
  NAME_MAX_LENGTH,
} from '../../users/domain/person-name.js';

/** One rule about the text of a name; a value that is not a string is IsString's to refuse. */
function NameRule(
  rule: string,
  message: string,
  holds: (name: string) => boolean,
): PropertyDecorator {
  return (target, propertyKey) => {
    registerDecorator({
      name: rule,
      target: target.constructor,
      propertyName: String(propertyKey),
      options: { message },
      validator: {
        validate: (value: unknown) => typeof value !== 'string' || holds(value),
      },
    });
  };
}

/**
 * BR-001-25: a name a person typed (sign-up, profile), trimmed and then refused, not rewritten,
 * when it has no visible character, is longer than the limit or is not one line.
 */
export function PersonNameField() {
  return applyDecorators(
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'string' ? value.trim() : value,
    ),
    IsString(),
    NameRule('hasVisibleCharacter', 'name needs a visible character', hasVisibleCharacter),
    NameRule(
      'isWithinNameLimit',
      `name must be at most ${NAME_MAX_LENGTH} characters`,
      isWithinNameLimit,
    ),
    NameRule('isOneLine', 'name must be a single line with no control characters', isOneLine),
  );
}
