import { Injectable } from '@nestjs/common';
import type { AccessContext } from '../access/access-context.js';
import { FavoritesRepository, type FavoriteRecord } from './favorites.repository.js';
import { AuctionsService } from '../auctions/auctions.service.js';
import { Auction } from '../auctions/interfaces/auction.interface.js';
import { DomainError } from '../common/errors/domain-error.js';
import {
  type PageRequest,
  type Paginated,
  pageOfList,
  paginated,
} from '../common/pagination/paginated.js';

/** A favorite as the opt-in listing shows it (BR-007-03): the property may no longer exist. */
export interface FavoriteListing {
  code: string;
  /** The property is active now (BR-004-16); false when it is gone. */
  active: boolean;
  addedAt: Date | null;
  /** Null when the property was deleted (#120). */
  auction: Auction | null;
}

@Injectable()
export class FavoritesService {
  constructor(
    // AR-08 / SPEC-002 BR-002-02: the account's own data, through its account-scoped repository.
    private readonly favorites: FavoritesRepository,
    private readonly auctionsService: AuctionsService,
  ) {}

  /**
   * AR-35: one page of the account's favorited auctions that are still active, most recently
   * favorited first (`_id` breaks createdAt ties). Favorites point at auctions by code, so a
   * re-imported auction (new `_id`) is still found. The active check needs each auction's phases,
   * so the account's codes are filtered first (light projection) and only the page is loaded whole.
   */
  async findPage(ctx: AccessContext, page: PageRequest): Promise<Paginated<Auction>> {
    const codes = await this.findCodes(ctx);
    const active = await this.auctionsService.findActiveCodes(codes);
    const { items: pageCodes, total } = pageOfList(
      codes.filter((code) => active.has(code)),
      page,
    );
    const auctions = new Map(
      (await this.auctionsService.findByCodes(pageCodes)).map((a) => [a.code, a]),
    );
    const items = pageCodes.flatMap((code) => auctions.get(code) ?? []);
    return paginated(items, total, page);
  }

  /** BR-002-02: every code the account favorited, active or not, most recent first; never another's. */
  findCodes(ctx: AccessContext): Promise<string[]> {
    return this.favorites.findCodes(ctx);
  }

  async findOne(ctx: AccessContext, auctionCode: string): Promise<FavoriteRecord | null> {
    // SC-10: compared by equality, whatever it holds; a non-string is never a favorite.
    if (typeof auctionCode !== 'string') return null;
    return this.favorites.findByCode(ctx, auctionCode);
  }

  /**
   * BR-007-03, AR-28 (expand): one page of EVERY favorite of the account, most recently favorited
   * first, whatever its availability. Each item says whether the property is active now (the one
   * predicate, with the injected clock, in `Auction.active`) and carries the property; a property
   * the cleanup job deleted (#120) keeps its row with its code, `active: false` and no property.
   * The page is cut in the database, so the order and the total never depend on what still exists.
   */
  async findPageIncludingUnavailable(
    ctx: AccessContext,
    page: PageRequest,
  ): Promise<Paginated<FavoriteListing>> {
    const [total, rows] = await Promise.all([
      this.favorites.count(ctx),
      this.favorites.findPage(ctx, page),
    ]);
    const found = new Map(
      (await this.auctionsService.findByCodes(rows.map((row) => row.auctionCode))).map((a) => [
        a.code,
        a,
      ]),
    );
    const items = rows.map((row): FavoriteListing => {
      const auction = found.get(row.auctionCode) ?? null;
      return {
        code: row.auctionCode,
        active: auction?.active ?? false,
        addedAt: row.createdAt ?? null,
        auction,
      };
    });
    return paginated(items, total, page);
  }

  /**
   * BR-007-04 / #158: favorites a property, idempotently. The code must name a property that
   * exists (AUCTION_NOT_FOUND otherwise, BEFORE anything is written), but it may be unavailable or
   * inactive: "Favoritar" stays on those pages (owner decision on #5). Two requests at once for the
   * same code both succeed with the one row (`addIfAbsent`).
   */
  async create(ctx: AccessContext, auctionCode: string): Promise<Auction> {
    const auctionDoc = await this.auctionsService.findDocumentByCode(auctionCode);
    if (!auctionDoc) {
      throw new DomainError('AUCTION_NOT_FOUND');
    }
    await this.favorites.addIfAbsent(ctx, auctionCode, auctionDoc._id);
    // AuctionsService maps the stored record, money included (AR-17, AR-09).
    return this.auctionsService.toAuction(auctionDoc);
  }

  async remove(ctx: AccessContext, auctionCode: string): Promise<boolean> {
    if (typeof auctionCode !== 'string') return false; // SC-10
    return this.favorites.removeByCode(ctx, auctionCode);
  }
}
