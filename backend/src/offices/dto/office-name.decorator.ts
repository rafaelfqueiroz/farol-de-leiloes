import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { registerDecorator } from 'class-validator';
import { isOfficeName, OFFICE_NAME_MAX_LENGTH } from '../domain/office-name.js';

/** BR-011-03: the name of an office a person typed, trimmed and then refused, not rewritten. */
export function OfficeNameField(): PropertyDecorator {
  return applyDecorators(
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'string' ? value.trim() : value,
    ),
    (target: object, propertyKey: string | symbol) => {
      registerDecorator({
        name: 'isOfficeName',
        target: target.constructor,
        propertyName: String(propertyKey),
        options: {
          message: `name must be one line of 1 to ${OFFICE_NAME_MAX_LENGTH} characters with no link, address or phone number`,
        },
        validator: {
          validate: (value: unknown) => typeof value === 'string' && isOfficeName(value),
        },
      });
    },
  );
}
