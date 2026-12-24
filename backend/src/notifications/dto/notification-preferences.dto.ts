// AR-34, AR-36: the preferences leave and enter the API through these classes only.
import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import type { ResolvedPreference } from '../domain/notification-events.js';

/** SC-10: far above events x channels; a longer list is refused. */
export const MAX_PREFERENCE_CHANGES = 50;

export class PreferenceChangeDto {
  @ApiProperty({ type: String, description: 'An event type of the preferences list' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  eventType!: string;

  @ApiProperty({
    enum: ['EMAIL', 'WHATSAPP'],
    description: 'EMAIL is the only channel; WHATSAPP is reserved and refused until SPEC-025',
  })
  @IsIn(['EMAIL', 'WHATSAPP'])
  channel!: string;

  @ApiProperty({ type: Boolean })
  @IsBoolean()
  enabled!: boolean;
}

export class UpdateNotificationPreferencesDto {
  @ApiProperty({ type: [PreferenceChangeDto], maxItems: MAX_PREFERENCE_CHANGES })
  @IsArray()
  @ArrayMaxSize(MAX_PREFERENCE_CHANGES)
  @ValidateNested({ each: true })
  @Type(() => PreferenceChangeDto)
  preferences!: PreferenceChangeDto[];
}

export class PreferenceChannelDto {
  @ApiProperty({ enum: ['EMAIL'] })
  channel: string;

  @ApiProperty({ type: Boolean })
  enabled: boolean;

  constructor(source: { channel: string; enabled: boolean }) {
    this.channel = source.channel;
    this.enabled = source.enabled;
  }
}

export class NotificationPreferenceDto {
  @ApiProperty({ type: String })
  eventType: string;

  @ApiProperty({ enum: ['ACCOUNT', 'DIGEST', 'INDIVIDUAL'] })
  delivery: string;

  @ApiProperty({ type: Boolean, description: 'False for an account notification (BR-008-07)' })
  optional: boolean;

  @ApiProperty({
    type: Boolean,
    description:
      'Shown, never changeable (BR-008-07). Always `!optional`; kept so a page reads the intent directly.',
  })
  locked: boolean;

  @ApiProperty({ type: [PreferenceChannelDto] })
  channels: PreferenceChannelDto[];

  constructor(source: ResolvedPreference) {
    this.eventType = source.eventType;
    this.delivery = source.delivery;
    this.optional = source.optional;
    this.locked = source.locked;
    this.channels = source.channels.map((channel) => new PreferenceChannelDto(channel));
  }
}

export class NotificationPreferencesResponseDto {
  @ApiProperty({ type: [NotificationPreferenceDto] })
  preferences: NotificationPreferenceDto[];

  constructor(source: readonly ResolvedPreference[]) {
    this.preferences = source.map((item) => new NotificationPreferenceDto(item));
  }
}

export class NotificationPreferencesUpdateResponseDto extends NotificationPreferencesResponseDto {
  @ApiProperty({
    type: Number,
    description:
      'Scheduled reminders cancelled by this change, in the same transaction: more than 0 only when it turned reminder e-mails off',
  })
  cancelledReminders: number;

  constructor(source: { preferences: readonly ResolvedPreference[]; cancelledReminders: number }) {
    super(source.preferences);
    this.cancelledReminders = source.cancelledReminders;
  }
}
