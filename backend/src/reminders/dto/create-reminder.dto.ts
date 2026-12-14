import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, IsNotEmpty, IsOptional, IsInt, Max, MaxLength, Min } from 'class-validator';
import { MAX_LEAD_MINUTES } from '../domain/reminder-schedule.js';
import { MAX_AUCTION_CODE_LENGTH } from '../../favorites/dto/add-favorite.dto.js';

/**
 * BR-007-13..16: a reminder for a date of a property (its round label) with a lead time. The
 * previous shape (`auctionId`, `scheduledAt`, `channel`) is gone since the AR-28 contract: a field
 * outside this class is refused with 400 (forbidNonWhitelisted).
 */
export class CreateReminderDto {
  @ApiProperty({ type: String, description: 'The property number' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_AUCTION_CODE_LENGTH) // SC-10: the same cap as a favorite's code
  auctionCode!: string;

  @ApiProperty({
    type: String,
    description: 'Which date of the property, as its round label ("2º Leilão")',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  roundLabel!: string;

  @ApiProperty({
    type: Number,
    minimum: 0,
    maximum: MAX_LEAD_MINUTES,
    description: 'Minutes before the date (a day is 1440); 0 is at the date itself',
  })
  @IsInt()
  @Min(0)
  @Max(MAX_LEAD_MINUTES)
  leadMinutes!: number;

  @ApiPropertyOptional({ type: String, maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
}
