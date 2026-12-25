// SPEC-008 BR-008-12, AR-34, AR-36: what the public unsubscribe routes take and answer: the token,
// and no name, address or count.
import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { UNSUBSCRIBE_KINDS, type UnsubscribeKind } from '../domain/unsubscribe.js';

/** SC-10: far above a token's 56 characters. */
export const MAX_UNSUBSCRIBE_TOKEN_LENGTH = 512;

export class UnsubscribeTokenDto {
  @ApiProperty({ type: String, description: 'The token of the unsubscribe link' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_UNSUBSCRIBE_TOKEN_LENGTH)
  token!: string;
}

class UnsubscribeKindDto {
  @ApiProperty({ enum: UNSUBSCRIBE_KINDS, description: 'The kind of e-mail the link came from' })
  kind: UnsubscribeKind;

  constructor(source: { kind: UnsubscribeKind }) {
    this.kind = source.kind;
  }
}

export class UnsubscribeConfirmedDto extends UnsubscribeKindDto {}

export class UnsubscribeStatusDto extends UnsubscribeKindDto {
  @ApiProperty({ type: Boolean, description: 'Whether that kind of e-mail is off' })
  off: boolean;

  constructor(source: { kind: UnsubscribeKind; off: boolean }) {
    super(source);
    this.off = source.off;
  }
}
