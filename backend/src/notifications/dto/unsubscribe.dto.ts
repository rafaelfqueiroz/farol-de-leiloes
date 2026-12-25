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

  constructor(kind: UnsubscribeKind) {
    this.kind = kind;
  }
}

export class UnsubscribeStateDto extends UnsubscribeKindDto {
  @ApiProperty({ type: Boolean, description: 'Whether that kind of e-mail is off' })
  off: boolean;

  constructor(source: { kind: UnsubscribeKind; off: boolean }) {
    super(source.kind);
    this.off = source.off;
  }
}

export class UnsubscribeStatusDto extends UnsubscribeStateDto {
  @ApiProperty({
    type: Boolean,
    description: 'Whether this link can still give back what it turned off (BR-008-37)',
  })
  undoable: boolean;

  constructor(source: { kind: UnsubscribeKind; off: boolean; undoable: boolean }) {
    super(source);
    this.undoable = source.undoable;
  }
}

export class UnsubscribeConfirmedDto extends UnsubscribeKindDto {
  @ApiProperty({
    type: Boolean,
    description: 'Whether this link turned something off that its undo can still give back',
  })
  undoable: boolean;

  constructor(source: { kind: UnsubscribeKind; undoable: boolean }) {
    super(source.kind);
    this.undoable = source.undoable;
  }
}
