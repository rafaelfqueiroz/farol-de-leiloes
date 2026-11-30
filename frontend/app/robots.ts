import { MetadataRoute } from 'next';
import { publicEnv } from '@/lib/env';

const SITE_URL = publicEnv.siteUrl;

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      // SPEC-009: the admin screens are private; /support is public
      disallow: ['/profile/', '/reminders/', '/admin/', '/api/'],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
