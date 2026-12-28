// SPEC-011 BR-011-39, SPEC-012 BR-012-31: who answers for the plan when an office changes owner.
import { Injectable } from '@nestjs/common';
import type { OfficeOwnerChangeListener } from './contracts/office-owner-change.listener.js';

@Injectable()
export class OfficeOwnerChangeRegistry {
  private registered: OfficeOwnerChangeListener | undefined;

  register(listener: OfficeOwnerChangeListener): void {
    if (this.registered) throw new Error('A change of owner has one listener, the plan side');
    this.registered = listener;
  }

  /**
   * It throws with none: an office whose owner changed with nobody to release the former payer would go
   * on being charged to them, so there is no change without it.
   */
  listener(): OfficeOwnerChangeListener {
    if (!this.registered) throw new Error('Nobody answers for the plan of an office (BR-012-31)');
    return this.registered;
  }
}
