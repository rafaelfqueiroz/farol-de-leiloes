import { MetadataRoute } from 'next';
import { backendFetch } from '@/lib/backend';
import { publicEnv } from '@/lib/env';
import { reportClientError } from '@/lib/report-client-error';

const SITE_URL = publicEnv.siteUrl;

interface AuctionCode {
  code: string;
  updatedAt: string;
}

async function fetchAuctionCodes(): Promise<AuctionCode[]> {
  try {
    const response = await backendFetch('/auctions/sitemap/codes', {
      next: { revalidate: 3600 },
    });

    if (!response.ok) {
      reportClientError(new Error(`Backend returned ${response.status}`), { where: 'sitemap' });
      return [];
    }

    const data = await response.json();
    return data.codes || [];
  } catch (error) {
    reportClientError(error, { where: 'sitemap' });
    return [];
  }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const auctionCodes = await fetchAuctionCodes();

  const auctionUrls: MetadataRoute.Sitemap = auctionCodes.map((auction) => ({
    url: `${SITE_URL}/auction/${encodeURIComponent(auction.code)}`,
    lastModified: new Date(auction.updatedAt),
    changeFrequency: 'daily',
    priority: 0.8,
  }));

  const staticPages: MetadataRoute.Sitemap = [
    {
      url: SITE_URL,
      lastModified: new Date(),
      changeFrequency: 'daily',
      priority: 1.0,
    },
    {
      url: `${SITE_URL}/plans`,
      lastModified: new Date(),
      changeFrequency: 'weekly',
      priority: 0.7,
    },
    // SPEC-009 BR-009-01: the questions and the support contact are public
    {
      url: `${SITE_URL}/support`,
      lastModified: new Date(),
      changeFrequency: 'monthly',
      priority: 0.5,
    },
    // SPEC-010 BR-010-02: the legal documents are public pages
    ...['termos', 'privacidade'].map((path) => ({
      url: `${SITE_URL}/${path}`,
      lastModified: new Date(),
      changeFrequency: 'monthly' as const,
      priority: 0.3,
    })),
  ];

  return [...staticPages, ...auctionUrls];
}
