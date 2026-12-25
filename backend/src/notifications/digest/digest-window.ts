// SPEC-008 (#8): what the accounts of one tick of a digest run share, each read once and only if
// asked for: the change entries of the run's usual window, the properties gone from Caixa's list for
// long, and when the last first run started. Nothing here is about an account.
import type { AuctionsService } from '../../auctions/auctions.service.js';
import type { PropertyChangeRecord } from '../../auctions/changes/property-change.repository.js';
import type { PropertyChangeService } from '../../auctions/changes/property-change.service.js';
import { forgottenBefore } from '../domain/digest-memory.js';

/**
 * AR-35: the most entries held for a whole run. A window with more is read account by account, by
 * that account's codes.
 */
export const DIGEST_SHARED_CHANGES_LIMIT = 50_000;

export interface DigestWindowReads {
  changes: PropertyChangeService;
  auctions: AuctionsService;
  primedUpTo(): Promise<Date | null>;
}

/** Keeps what `read` answered; a read that failed is made again by the next caller. */
function once<T>(read: () => Promise<T>): () => Promise<T> {
  let kept: Promise<T> | undefined;
  return () => {
    kept ??= read().catch((error: unknown) => {
      kept = undefined;
      throw error;
    });
    return kept;
  };
}

export class DigestWindow {
  /** Nothing from at or before this instant is told (the last first run). */
  readonly primedUpTo: () => Promise<Date | null>;
  /** The codes the digest forgets (BR-008-17). */
  readonly forgotten: () => Promise<ReadonlySet<string>>;
  private readonly shared: () => Promise<Map<string, PropertyChangeRecord[]> | null>;

  constructor(
    private readonly reads: DigestWindowReads,
    /** The end of the previous finished run: where most accounts' windows start. */
    private readonly after: Date | null,
    private readonly upTo: Date,
  ) {
    this.primedUpTo = once(() => reads.primedUpTo());
    this.forgotten = once(async () => {
      return new Set(await reads.auctions.findCodesGoneSinceByJob(forgottenBefore(upTo)));
    });
    this.shared = once(() => this.readShared());
  }

  private async readShared(): Promise<Map<string, PropertyChangeRecord[]> | null> {
    if (!this.after) return null;
    const found = await this.reads.changes.findAllBetweenByJob(
      this.after,
      this.upTo,
      DIGEST_SHARED_CHANGES_LIMIT,
    );
    if (!found) return null;
    const byCode = new Map<string, PropertyChangeRecord[]>();
    for (const entry of found) {
      const list = byCode.get(entry.propertyCode);
      if (list) list.push(entry);
      else byCode.set(entry.propertyCode, [entry]);
    }
    return byCode;
  }

  /** The entries of `codes` after `lower` and up to the run's instant. */
  async entries(codes: readonly string[], lower: Date): Promise<PropertyChangeRecord[]> {
    if (codes.length === 0) return [];
    // An account whose window starts before the shared one is read by itself.
    const shared = this.after && lower >= this.after ? await this.shared() : null;
    if (!shared) return this.reads.changes.findForCodesByJob(codes, lower, this.upTo);
    return codes
      .flatMap((code) => shared.get(code) ?? [])
      .filter((entry) => entry.createdAt > lower);
  }
}
