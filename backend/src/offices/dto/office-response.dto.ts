// AR-36: the office and its members leave the API through these classes, each field copied
// explicitly. No account id: a member is named by the membership id (BR-011-07).
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { OFFICE_ROLES, type OfficeRole } from '../../access/domain/personas.js';
import type { OfficeMemberView } from '../domain/office-members.js';
import type { OwnerRequestView } from '../domain/owner-request.js';
import type { OfficeView } from '../offices.service.js';

const ROLE = { enum: OFFICE_ROLES, enumName: 'OfficeRole' } as const;

export class OfficeOwnerRequestDto {
  @ApiProperty({
    type: String,
    description: 'The membership id of the colleague asked to take the office over',
  })
  memberId: string;

  @ApiProperty({ type: String, description: 'Their name' })
  memberName: string;

  @ApiProperty({
    enum: ['open', 'declined', 'expired'],
    enumName: 'OfficeOwnerRequestStatus',
    description:
      'The colleague only ever sees an open one. The other two tell the owner how the last request ' +
      'ended, until it is dismissed',
  })
  status: OwnerRequestView['status'];

  @ApiProperty({ type: String, format: 'date-time' })
  requestedAt: Date;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'From this instant on it can no longer be accepted (7 days, BR-011-39)',
  })
  validUntil: Date;

  @ApiPropertyOptional({
    type: Boolean,
    description:
      'Only in the answer to the owner. False: its e-mail surely did not go out, so the same ' +
      'colleague can be asked again at once. True: the mail server accepted it, or may have (its ' +
      'answer was lost), so it counts for the 24 hours. It never says that it was delivered',
  })
  emailSent?: boolean;

  constructor(request: OwnerRequestView) {
    this.memberId = request.memberId;
    this.memberName = request.memberName;
    this.status = request.status;
    this.requestedAt = request.askedAt;
    this.validUntil = request.until;
    if (request.emailSent !== undefined) this.emailSent = request.emailSent;
  }
}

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

  @ApiProperty({
    type: OfficeOwnerRequestDto,
    nullable: true,
    description:
      'The request to pass the ownership (BR-011-39), for the owner and for the colleague it was ' +
      'made to. Null when there is none, and for any other member, who is not told of it',
  })
  ownerRequest: OfficeOwnerRequestDto | null;

  @ApiProperty({
    type: Boolean,
    description:
      'Whether the plan of the office has ended (SPEC-012 BR-012-21). For any member; the plan ' +
      'itself is for the owner only, in GET /api/office/subscription (BR-012-11)',
  })
  planLapsed: boolean;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'Once the plan has ended: the instant from which the office is read-only, past or future ' +
      '(SPEC-012 BR-012-28). Null while a plan is in effect. Null with `planLapsed` true: the office ' +
      'is read-only already, and since when is not known',
  })
  readOnlyAt: Date | null;

  constructor(office: OfficeView) {
    this.id = office.id;
    this.name = office.name;
    this.role = office.role;
    this.memberSince = office.memberSince;
    this.ownerName = office.ownerName;
    this.ownerRequest = office.ownerRequest && new OfficeOwnerRequestDto(office.ownerRequest);
    this.planLapsed = office.planLapsed;
    this.readOnlyAt = office.readOnlyAt;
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
