import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { cache } from 'react';
import AuctionDetail from '@/app/components/auction/AuctionDetail';
import { isAuctionCode, type AuctionRecord } from '@/lib/auction';
import { cardHeading, forSale, safeHttpUrl } from '@/lib/auction-view';
import { backendFetch } from '@/lib/backend';
import { fetchLastUpdatedAt } from '@/lib/last-update-server';
import { publicEnv } from '@/lib/env';
import { formatMoney } from '@/lib/money';

const SITE_URL = publicEnv.siteUrl;

// BR-005-23: never prerendered or cached; see `loadAuction`.
export const dynamic = 'force-dynamic';

// BR-005-23: whether a property is still for sale is decided at the time of the request, so the
// page is never served from a cache: `force-dynamic` makes the page dynamic and `no-store` on the
// fetch keeps it out of the data cache. The request is made on every view, so a hung backend must
// fail fast to error.tsx rather than hold the render. Precedent: MAINTENANCE_TIMEOUT_MS in
// lib/maintenance-server.ts.
export const AUCTION_FETCH_TIMEOUT_MS = 5_000;

// BR-005-17: the last daily update is a secondary line of the price card, so it never holds the page
// back: a shorter bound than the property's, and a miss only leaves the line out.
export const LAST_UPDATE_TIMEOUT_MS = 2_000;

class AuctionUnavailableError extends Error {}

/**
 * The property, or null when the API does not know the code (BR-005-24). Any other failure throws,
 * so the route's `error.tsx` answers instead of a false "not found". One request per render
 * (`cache`): the page and its metadata share the answer.
 */
const loadAuction = cache(async (code: string): Promise<AuctionRecord | null> => {
  // SC-10: only a Caixa number goes into the backend path
  if (!isAuctionCode(code)) return null;
  const response = await backendFetch(`/auctions/${encodeURIComponent(code)}`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(AUCTION_FETCH_TIMEOUT_MS),
  });
  if (response.status === 404) return null;
  // the status only (SC-15): never the body
  if (!response.ok)
    throw new AuctionUnavailableError(`GET /auctions/:code answered ${response.status}`);
  return (await response.json()) as AuctionRecord;
});

type PageProps = {
  params: Promise<{ code: string }>;
};

function placeOf(address: AuctionRecord['address']): string {
  return [address?.city, address?.state].filter(Boolean).join('/');
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { code } = await params;
  const t = await getTranslations('auctionDetail.metadata');
  const siteName = (await getTranslations('patterns.logo'))('name');

  let auction: AuctionRecord | null;
  try {
    auction = await loadAuction(code);
  } catch {
    // the page itself shows the error; the metadata stays generic and does not fail the render
    return {
      title: t('siteTitle', { title: t('fallbackName'), siteName }),
      description: t('summary', { location: t('location') }),
      robots: { index: false },
    };
  }

  if (!auction) {
    return {
      title: t('siteTitle', { title: t('notFound'), siteName }),
      description: t('notFoundDescription'),
      robots: { index: false },
    };
  }

  // Structured fields first (type, neighbourhood, city, UF, price, our own photo); the Caixa
  // `title` is only the last fallback of `cardHeading`, when the type or place is missing, so the
  // metadata matches the page's h1. It is plain text that Next escapes in metadata, and the JSON-LD
  // escapes `<` (SC-17). The Caixa description is never used (SC-24).
  const { title } = cardHeading(auction);
  const description = [
    t('summary', { location: placeOf(auction.address) || t('location') }),
    auction.currentMinimumPrice
      ? t('minimumBid', { price: formatMoney(auction.currentMinimumPrice) })
      : '',
  ]
    .filter(Boolean)
    .join(' ');
  const photo = safeHttpUrl(auction.photoUrls[0]);
  const url = `${SITE_URL}/auction/${encodeURIComponent(auction.code)}`;

  return {
    title: t('siteTitle', { title, siteName }),
    description,
    // BR-005-23, owner decision j: reachable by its address, out of the search engines
    ...(forSale(auction) ? {} : { robots: { index: false } }),
    openGraph: {
      title,
      description,
      type: 'website',
      url,
      images: photo ? [{ url: photo, width: 1200, height: 630, alt: title }] : undefined,
      locale: 'pt_BR',
      siteName,
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: photo ? [photo] : undefined,
    },
    alternates: { canonical: url },
  };
}

function generateJsonLd(auction: AuctionRecord) {
  const photo = safeHttpUrl(auction.photoUrls[0]);
  const { address } = auction;
  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: cardHeading(auction).title,
    ...(photo ? { image: photo } : {}),
    offers: {
      '@type': 'Offer',
      // schema.org takes the price as a decimal string, which is what the API sends (AR-17)
      price: auction.currentMinimumPrice ?? undefined,
      priceCurrency: 'BRL',
      availability: forSale(auction) ? 'https://schema.org/InStock' : 'https://schema.org/SoldOut',
      url: `${SITE_URL}/auction/${encodeURIComponent(auction.code)}`,
    },
    ...(address && {
      address: {
        '@type': 'PostalAddress',
        streetAddress: address.street,
        addressLocality: address.city,
        addressRegion: address.state,
        postalCode: address.zipcode,
        addressCountry: 'BR',
      },
    }),
  };
}

export default async function AuctionDetailPage({ params }: PageProps) {
  const { code } = await params;
  // in parallel: neither waits for the other; the last update never throws, and a code that is not
  // a Caixa number (a 404 with no request, SC-10) asks the API for nothing
  const [auction, lastUpdate] = await Promise.all([
    loadAuction(code),
    isAuctionCode(code)
      ? fetchLastUpdatedAt('property page last-update', { timeoutMs: LAST_UPDATE_TIMEOUT_MS })
      : null,
  ]);
  if (!auction) notFound();

  return (
    <>
      <script
        type="application/ld+json"
        // SC-17: property text must never terminate the JSON script element.
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(generateJsonLd(auction)).replace(/</g, '\\u003c'),
        }}
      />
      <AuctionDetail auction={auction} lastUpdate={lastUpdate} />
    </>
  );
}
