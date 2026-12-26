import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength, registerDecorator } from 'class-validator';
import { isOneLine } from '../../common/text/single-line.js';
import { NAME_MAX_LENGTH } from '../../users/domain/person-name.js';

function IsOneLine(): PropertyDecorator {
  return (target, propertyKey) => {
    registerDecorator({
      name: 'isOneLine',
      target: target.constructor,
      propertyName: String(propertyKey),
      options: { message: 'name must be a single line with no control characters' },
      validator: {
        validate: (value: unknown) => typeof value !== 'string' || isOneLine(value),
      },
    });
  };
}

/**
 * BR-001-25: a name a person typed (sign-up, profile), trimmed and then refused, not rewritten,
 * when it is empty, longer than the limit or not one line.
 */
export function PersonNameField() {
  return applyDecorators(
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'string' ? value.trim() : value,
    ),
    IsString(),
    IsNotEmpty(),
    MaxLength(NAME_MAX_LENGTH),
    IsOneLine(),
  );
}
