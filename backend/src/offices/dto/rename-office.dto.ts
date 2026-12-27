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
      'One line. Refused when it holds something a mail program turns into a link: `://`, `www.` or ' +
      'a word such as `site.com`',
  })
  @OfficeNameField()
  name!: string;
}
