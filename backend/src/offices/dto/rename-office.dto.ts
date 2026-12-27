import { ApiProperty } from '@nestjs/swagger';
import { OFFICE_NAME_MAX_LENGTH } from '../domain/office-name.js';
import { OfficeNameField } from './office-name.decorator.js';

/** BR-011-03: the rename takes the name and nothing else (SC-10). */
export class RenameOfficeDto {
  @ApiProperty({
    type: String,
    minLength: 1,
    maxLength: OFFICE_NAME_MAX_LENGTH,
    description:
      'One line with no link, address or phone number. Refused: `://`, `www.`, a word such as ' +
      '`site.com`, an IPv4 address such as `192.0.2.10`, and eight or more digits with only ' +
      'spaces, dots, dashes, parentheses or a plus sign between them',
  })
  @OfficeNameField()
  name!: string;
}
