import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsNotEmpty,
  IsEnum,
  IsOptional,
  IsDateString,
  IsInt,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { ReminderChannel } from '../schemas/reminder.schema.js';
import { MAX_LEAD_MINUTES } from '../domain/reminder-schedule.js';
import { MAX_AUCTION_CODE_LENGTH } from '../../favorites/dto/add-favorite.dto.js';

/**
 * Two shapes, one endpoint (AR-28): the NEW one (`auctionCode`, `roundLabel`, `leadMinutes`) and the
 * LEGACY one the deployed UI sends (`auctionId`, `scheduledAt`, `channel`). `auctionId` present
 * means legacy and the new fields are ignored; a request is validated as the shape it is.
 */
export class CreateReminderDto {
  @ApiPropertyOptional({ type: String, description: 'The property number (new shape)' })
  @ValidateIf((dto: CreateReminderDto) => dto.auctionId === undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_AUCTION_CODE_LENGTH) // SC-10: the same cap as a favorite's code
  auctionCode?: string;

  @ApiPropertyOptional({
    type: String,
    description: 'Which date of the property, as its round label ("2º Leilão") (new shape)',
  })
  @ValidateIf((dto: CreateReminderDto) => dto.auctionId === undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  roundLabel?: string;

  @ApiPropertyOptional({
    type: Number,
    minimum: 0,
    maximum: MAX_LEAD_MINUTES,
    description: 'Minutes before the date (a day is 1440); 0 is at the date itself (new shape)',
  })
  @ValidateIf((dto: CreateReminderDto) => dto.auctionId === undefined)
  @IsInt()
  @Min(0)
  @Max(MAX_LEAD_MINUTES)
  leadMinutes?: number;

  @ApiPropertyOptional({
    type: String,
    deprecated: true,
    description: 'LEGACY shape: the property number (or id); with `scheduledAt`',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_AUCTION_CODE_LENGTH) // SC-10: a property number or an id (24 hex), both within it
  auctionId?: string;

  @ApiPropertyOptional({
    enum: ReminderChannel,
    enumName: 'ReminderChannel',
    deprecated: true,
    description: 'LEGACY shape: ignored, delivery follows the e-mail (DL-007-05)',
  })
  @IsOptional()
  @IsEnum(ReminderChannel)
  channel?: ReminderChannel;

  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    deprecated: true,
    description: 'LEGACY shape: the send time wanted; mapped to a round and a lead time',
  })
  @ValidateIf((dto: CreateReminderDto) => dto.auctionId !== undefined)
  @IsDateString()
  @IsNotEmpty()
  scheduledAt?: string;

  @ApiPropertyOptional({ type: String, maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
}
