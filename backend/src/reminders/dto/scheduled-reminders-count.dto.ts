// AR-36: the count leaves the API through this class.
import { ApiProperty } from '@nestjs/swagger';

export class ScheduledRemindersCountDto {
  @ApiProperty({ type: Number })
  count: number;

  constructor(count: number) {
    this.count = count;
  }
}
