// SPEC-008 (#8): what one tick of a digest run reads of the import data and of the runs. Shared by
// that tick's accounts, each read once a tick and only if asked for: the change entries of the run's
// usual window and when the last first run started. Nothing kept here is about an account; the
// properties gone from Caixa's list for long are asked for each account's codes alone.
import type { AuctionsService } from '../../auctions/auctions.service.js';
import type { PropertyChangeRecord } from '../../auctions/changes/property-change.repository.js';
import type { PropertyChangeService } from '../../auctions/changes/property-change.service.js';
import { forgottenBefore } from '../domain/digest-memory.js';

/**
 * AR-35: the most entries held at once for a tick's accounts. A window with more is read account by
 * account, by that account's codes.
 */
export const DIGEST_SHARED_CHANGES_LIMIT = 50_000;

/** No upper bound on an entry's instant: the last one a Date holds. */
const NO_END = new Date(8_640_000_000_000_000);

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
  private readonly shared: () => Promise<Map<string, PropertyChangeRecord[]> | null>;

  constructor(
    private readonly reads: DigestWindowReads,
    /** The end of the previous finished run: where most accounts' windows start. */
    private readonly after: Date | null,
    private readonly upTo: Date,
  ) {
    this.primedUpTo = once(() => reads.primedUpTo());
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

  /** The codes among `codes` that the digest forgets (BR-008-17). */
  async forgottenAmong(codes: readonly string[]): Promise<ReadonlySet<string>> {
    const before = forgottenBefore(this.upTo);
    return new Set(await this.reads.auctions.findCodesGoneSinceByJob(before, codes));
  }

  /** The entries of `codes` after the run's instant, a later import's (BR-008-17). */
  async entriesAfter(codes: readonly string[]): Promise<PropertyChangeRecord[]> {
    if (codes.length === 0) return [];
    return this.reads.changes.findForCodesByJob(codes, this.upTo, NO_END);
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
