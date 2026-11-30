// AR-36, BR-009-11: a support request leaves the ADMIN's routes through these classes, each field copied
// explicitly. The text is a plain string: the API never wraps or marks it up, and the admin's screen
// shows it as text (BR-009-11). The requester's name and address are what the team needs to answer by
// email (BR-009-10); nothing else of the account, no outbox state, and of another admin's grant only
// who holds it and until when (never its id).
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { OpenedGrant } from '../../admin-access/support-grant.service.js';
import { SupportRequestSummaryDto } from './support-request-response.dto.js';
import type { SupportRequestRecord } from '../support-requests.repository.js';

/** The requester, as the team needs to know them to answer (BR-009-10). */
export class SupportRequesterDto {
  @ApiProperty({ type: String, nullable: true })
  name: string | null;

  @ApiProperty({ type: String, nullable: true })
  email: string | null;

  constructor(requester: { readonly name: string; readonly email: string } | null) {
    this.name = requester?.name ?? null;
    this.email = requester?.email ?? null;
  }
}

/** The grant THIS admin holds on the request (BR-009-12, BR-002-24); never another admin's. */
export class SupportGrantDto {
  @ApiProperty({ type: String })
  id: string;

  @ApiProperty({ type: String })
  supportRequestId: string;

  @ApiProperty({ type: String, format: 'date-time' })
  openedAt: Date;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Seven days after it opened (BR-002-26)',
  })
  expiresAt: Date;

  constructor(grant: OpenedGrant) {
    this.id = grant.id;
    this.supportRequestId = grant.supportRequestId;
    this.openedAt = grant.openedAt;
    this.expiresAt = grant.expiresAt;
  }
}

/** One row of the admin's queue (BR-009-12): the request and who sent it, to answer by email. */
export class SupportRequestAdminSummaryDto extends SupportRequestSummaryDto {
  @ApiProperty({ type: () => SupportRequesterDto })
  requester: SupportRequesterDto;

  constructor(
    request: SupportRequestRecord,
    requester: { readonly name: string; readonly email: string } | null,
  ) {
    super(request);
    this.requester = new SupportRequesterDto(requester);
  }
}

/**
 * Another admin's open grant on the request (BR-009-12, frame b8 of #9): who and until when, so a
 * second admin knows why they cannot open one. No grant id: it cannot be used or even named.
 */
export class SupportOtherGrantDto {
  @ApiProperty({ type: String, nullable: true, description: 'The holder’s current name' })
  adminName: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  openedAt: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  expiresAt: Date;

  constructor(grant: {
    readonly adminName: string | null;
    readonly openedAt: Date;
    readonly expiresAt: Date;
  }) {
    this.adminName = grant.adminName;
    this.openedAt = grant.openedAt;
    this.expiresAt = grant.expiresAt;
  }
}

/** A request in full, for the admin who answers it by email (BR-009-10, BR-009-12). */
export class SupportRequestAdminDetailDto extends SupportRequestAdminSummaryDto {
  @ApiProperty({
    type: String,
    description: 'The message as typed: plain text, never markup (BR-009-11)',
  })
  message: string;

  @ApiPropertyOptional({ type: String, format: 'date-time' })
  dataAccessWithdrawnAt?: Date;

  @ApiPropertyOptional({ type: String, format: 'date-time', description: 'When it was closed' })
  closedAt?: Date;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The current name of the admin who closed it; null while it is open or unknown',
  })
  closedByName: string | null;

  @ApiProperty({
    type: () => SupportGrantDto,
    nullable: true,
    description:
      'The grant this admin holds on the request, if any and still valid; null otherwise',
  })
  grant: SupportGrantDto | null;

  @ApiProperty({
    type: () => SupportOtherGrantDto,
    nullable: true,
    description: 'Another admin’s open grant: its holder and instants only, never its id',
  })
  otherGrant: SupportOtherGrantDto | null;

  constructor(
    request: SupportRequestRecord,
    requester: { readonly name: string; readonly email: string } | null,
    extra: {
      readonly grant: OpenedGrant | null;
      readonly otherGrant: {
        readonly adminName: string | null;
        readonly openedAt: Date;
        readonly expiresAt: Date;
      } | null;
      readonly closedByName: string | null;
    },
  ) {
    super(request, requester);
    this.message = request.message;
    this.dataAccessWithdrawnAt = request.dataAccessWithdrawnAt;
    this.closedAt = request.closedAt;
    this.closedByName = extra.closedByName;
    this.grant = extra.grant ? new SupportGrantDto(extra.grant) : null;
    this.otherGrant = extra.otherGrant ? new SupportOtherGrantDto(extra.otherGrant) : null;
  }
}
