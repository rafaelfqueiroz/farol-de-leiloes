import { Injectable } from '@nestjs/common';

/**
 * AR-24 (the twin of `Clock` for waiting): code that must pause (between two requests to Caixa,
 * for the e-mail send rate) asks a `Sleeper` instead of calling `setTimeout`, so a spec runs the
 * pause in fake time (TS-06) and never really waits. An abstract class so it doubles as the Nest
 * injection token.
 */
export abstract class Sleeper {
  abstract sleep(milliseconds: number): Promise<void>;
}

/**
 * The real one: the pause is real. AuctionsModule provides it for the detail collection (SC-24),
 * EmailModule for the send rate and the retry of a rate refusal (SPEC-008, #8).
 */
@Injectable()
export class SystemSleeper extends Sleeper {
  sleep(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }
}
