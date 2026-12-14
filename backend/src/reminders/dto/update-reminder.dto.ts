import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsInt, Max, MaxLength, Min, IsString } from 'class-validator';
import { MAX_LEAD_MINUTES } from '../domain/reminder-schedule.js';

/** BR-007-20: what a scheduled reminder may change. The legacy `scheduledAt` and `channel` are gone (AR-28). */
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

  @ApiPropertyOptional({ type: String, maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
}
