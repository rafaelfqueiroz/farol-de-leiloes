// AR-36: the office and its members leave the API through these classes, each field copied
// explicitly. No account id: a member is named by the membership id (BR-011-07).
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { OFFICE_ROLES, type OfficeRole } from '../../access/domain/personas.js';
import type { OfficeMemberView } from '../domain/office-members.js';
import type { OfficeView } from '../offices.service.js';

const ROLE = { enum: OFFICE_ROLES, enumName: 'OfficeRole' } as const;

export class OfficeResponseDto {
  @ApiProperty({ type: String })
  id: string;

  @ApiProperty({ type: String })
  name: string;

  @ApiProperty({ ...ROLE, description: 'The role of the caller in the office (BR-011-05)' })
  role: OfficeRole;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Since when the caller is a member; a person who came back, since they did',
  })
  memberSince: Date;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The name of the office owner; null while the office has none',
  })
  ownerName: string | null;

  constructor(office: OfficeView) {
    this.id = office.id;
    this.name = office.name;
    this.role = office.role;
    this.memberSince = office.memberSince;
    this.ownerName = office.ownerName;
  }
}

export class OfficeMemberResponseDto {
  @ApiProperty({ type: String, description: 'The membership id, not the account id' })
  id: string;

  @ApiProperty({ type: String })
  name: string;

  @ApiProperty({ type: String })
  email: string;

  @ApiProperty(ROLE)
  role: OfficeRole;

  @ApiProperty({ type: String, format: 'date-time' })
  memberSince: Date;

  @ApiProperty({ type: Boolean, description: 'Whether this member is the caller' })
  isCaller: boolean;

  @ApiPropertyOptional({
    type: Boolean,
    description:
      'Whether the account of this member is deactivated (BR-011-14). Only in the answer to the ' +
      'office owner; absent for any other member',
  })
  accountDeactivated?: boolean;

  constructor(member: OfficeMemberView) {
    this.id = member.id;
    this.name = member.name;
    this.email = member.email;
    this.role = member.role;
    this.memberSince = member.since;
    this.isCaller = member.isCaller;
    if (member.accountDeactivated !== undefined) {
      this.accountDeactivated = member.accountDeactivated;
    }
  }
}
