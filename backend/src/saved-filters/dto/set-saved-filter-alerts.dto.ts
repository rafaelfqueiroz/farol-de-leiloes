import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

/** SPEC-008 BR-008-14: the alert switch takes `enabled` and nothing else (AR-34). */
export class SetSavedFilterAlertsDto {
  @ApiProperty({
    type: Boolean,
    description:
      'true turns the alerts on (recording what matches now as known); false turns them off',
  })
  @IsBoolean()
  enabled!: boolean;
}
