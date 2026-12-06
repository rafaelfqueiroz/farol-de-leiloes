import { MetadataRoute } from 'next';
import { publicEnv } from '@/lib/env';

const SITE_URL = publicEnv.siteUrl;

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      // SPEC-009: the admin screens are private; /support is public. SPEC-005: favourites are private; SPEC-007: so are the saved filters
      // '/favorites' has no trailing slash on purpose: /favorites is a single page, so the page itself matches
      disallow: ['/profile/', '/reminders/', '/favorites', '/saved-filters', '/admin/', '/api/'],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
