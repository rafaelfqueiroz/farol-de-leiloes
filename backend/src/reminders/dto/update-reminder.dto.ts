import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsOptional,
  IsDateString,
  IsInt,
  Max,
  MaxLength,
  Min,
  IsString,
} from 'class-validator';
import { ReminderChannel } from '../schemas/reminder.schema.js';
import { MAX_LEAD_MINUTES } from '../domain/reminder-schedule.js';

export class UpdateReminderDto {
  @ApiPropertyOptional({
    type: Number,
    minimum: 0,
    maximum: MAX_LEAD_MINUTES,
    description: 'BR-007-20: the new lead time, in minutes before the date',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_LEAD_MINUTES)
  leadMinutes?: number;

  @ApiPropertyOptional({
    enum: ReminderChannel,
    enumName: 'ReminderChannel',
    deprecated: true,
    description: 'LEGACY: ignored, delivery follows the e-mail (DL-007-05)',
  })
  @IsOptional()
  @IsEnum(ReminderChannel)
  channel?: ReminderChannel;

  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    deprecated: true,
    description: 'LEGACY: the send time wanted; ignored when `leadMinutes` is given',
  })
  @IsOptional()
  @IsDateString()
  scheduledAt?: string;

  @ApiPropertyOptional({ type: String, maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
}
