import { MetadataRoute } from 'next';
import { publicEnv } from '@/lib/env';

const SITE_URL = publicEnv.siteUrl;

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      // SPEC-009: the admin screens are private; /support is public. SPEC-005: favourites are private
      disallow: ['/profile/', '/reminders/', '/favorites', '/admin/', '/api/'],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
