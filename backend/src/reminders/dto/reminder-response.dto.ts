// AR-36: a reminder leaves the API through these classes, each field copied explicitly.
import { ApiProperty } from '@nestjs/swagger';
import {
  ReminderCancelReason,
  ReminderChannel,
  ReminderState,
  ReminderStatus,
} from '../schemas/reminder.schema.js';
import { stateOfStored } from '../domain/reminder-state.js';
import { PopulatedReminder, ReminderAuction } from '../interfaces/reminder.interface.js';

/** The auction a reminder is about; empty values when the auction no longer exists. */
export class ReminderAuctionDto {
  @ApiProperty({ type: String, description: 'Empty when the auction no longer exists' })
  _id: string;

  @ApiProperty({ type: String, description: 'Empty when the auction no longer exists' })
  code: string;

  @ApiProperty({ type: String, nullable: true })
  title: string | null;

  @ApiProperty({ type: String, nullable: true })
  city: string | null;

  @ApiProperty({ type: String, nullable: true })
  state: string | null;

  @ApiProperty({ type: String, nullable: true })
  detailsUrl: string | null;

  constructor(auction: ReminderAuction) {
    this._id = auction?._id.toString() ?? '';
    this.code = auction?.code ?? '';
    this.title = auction?.title ?? null;
    this.city = auction?.address?.city ?? null;
    this.state = auction?.address?.state ?? null;
    this.detailsUrl = auction?.detailsUrl ?? null;
  }
}

export class ReminderResponseDto {
  @ApiProperty({ type: String })
  _id: string;

  @ApiProperty({ type: String, description: 'The property number' })
  auctionCode: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Which date of the property the reminder is for (a round label); null for a fixed-time reminder that predates rounds',
  })
  roundLabel: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  dateAt: Date | null;

  @ApiProperty({ type: Number, nullable: true, description: 'Minutes before the date' })
  leadMinutes: number | null;

  @ApiProperty({ type: String, format: 'date-time', description: 'The date minus the lead time' })
  sendAt: Date;

  @ApiProperty({ enum: ReminderState, enumName: 'ReminderState' })
  state: ReminderState;

  @ApiProperty({ enum: ReminderCancelReason, enumName: 'ReminderCancelReason', nullable: true })
  cancelReason: ReminderCancelReason | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  sentAt: Date | null;

  @ApiProperty({
    enum: ReminderChannel,
    enumName: 'ReminderChannel',
    deprecated: true,
    description: 'LEGACY (AR-28): delivery is by e-mail; dropped by a later contract step',
  })
  channel: ReminderChannel;

  @ApiProperty({
    type: String,
    format: 'date-time',
    deprecated: true,
    description: 'LEGACY (AR-28): equal to `sendAt`',
  })
  scheduledAt: Date;

  @ApiProperty({ type: String, nullable: true })
  description: string | null;

  @ApiProperty({
    enum: ReminderStatus,
    enumName: 'ReminderStatus',
    deprecated: true,
    description: 'LEGACY (AR-28): derived from `state`',
  })
  status: ReminderStatus;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({ type: () => ReminderAuctionDto })
  auction: ReminderAuctionDto;

  constructor(reminder: PopulatedReminder) {
    this._id = reminder._id.toString();
    const auction = reminder.auction;
    this.auctionCode = reminder.auctionCode ?? auction?.code ?? '';
    this.roundLabel = reminder.roundLabel ?? null;
    this.dateAt = reminder.dateAt ?? null;
    this.leadMinutes = reminder.leadMinutes ?? null;
    // AR-28: the previous release writes only `scheduledAt` (and `status`), so `scheduledAt` is the
    // send time and the legacy writer's last word wins until the contract step.
    this.sendAt = reminder.scheduledAt;
    this.state = stateOfStored(reminder);
    this.cancelReason = reminder.cancelReason ?? null;
    this.sentAt = reminder.sentAt ?? null;
    this.channel = reminder.channel;
    this.scheduledAt = reminder.scheduledAt;
    this.description = reminder.description ?? null;
    this.status = reminder.status;
    this.createdAt = reminder.createdAt;
    this.auction = new ReminderAuctionDto(auction);
  }
}
