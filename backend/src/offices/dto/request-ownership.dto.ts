import { ApiProperty } from '@nestjs/swagger';
import { IsString } from 'class-validator';

/** BR-011-39: who is asked to take the office over, and nothing else (SC-10). */
export class RequestOwnershipDto {
  @ApiProperty({
    type: String,
    description: 'The membership id of a colleague, as the list of members gives it',
  })
  @IsString()
  memberId!: string;
}
