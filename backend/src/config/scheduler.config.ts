import { registerAs } from '@nestjs/config';
import { validateEnv, type Env } from './env.js';
import { DEFAULT_SEARCH_MAX_TIME_MS } from './env.schema.js';

export interface SchedulerConfig {
  import: SchedulerImportConfig;
  scraper: SchedulerScraperConfig;
  cache: CacheConfig;
  search: SearchConfig;
  reminders: SchedulerRemindersConfig;
  subscriptionsReconcile: SchedulerSubscriptionsReconcileConfig;
  accountPurge: SchedulerAccountPurgeConfig;
  dataExport: SchedulerDataExportConfig;
  documentRetention: SchedulerDocumentRetentionConfig;
  supportMail: SchedulerSupportMailConfig;
  digest: SchedulerDigestConfig;
}

export interface SchedulerRemindersConfig {
  enabled: boolean;
  /** REMINDERS_MAX_ATTEMPTS (BR-008-32). */
  maxAttempts: number;
}

export interface SchedulerSubscriptionsReconcileConfig {
  enabled: boolean;
}

export interface SchedulerAccountPurgeConfig {
  enabled: boolean;
}

export interface SchedulerDataExportConfig {
  enabled: boolean;
}

export interface SchedulerDocumentRetentionConfig {
  enabled: boolean;
}

export interface SchedulerSupportMailConfig {
  enabled: boolean;
}

export interface SchedulerDigestConfig {
  /** DIGEST_ENABLED (SPEC-008): off unless set. */
  enabled: boolean;
}

export interface SchedulerImportConfig {
  enabled: boolean;
  onStartup: boolean;
}

export interface SchedulerScraperConfig {
  /** SCRAPER_ENABLED: whether the daily import's detail-collection pass collects anything. */
  enabled: boolean;
}

export interface CacheConfig {
  neighborhoodsTtl: number;
  neighborhoodsEnabled: boolean;
}

export interface SearchConfig {
  /** SEARCH_MAX_TIME_MS: maxTimeMS of every search and options query (AR-35). */
  maxTimeMs: number;
}

/** What the search uses when no configuration is injected (unit specs): the schema's default. */
export { DEFAULT_SEARCH_MAX_TIME_MS };

export const KEY = 'SchedulerConfig';

/** The job and cache settings out of the validated environment (AR-41). */
export function schedulerConfigFrom(env: Env): SchedulerConfig {
  return {
    import: { enabled: env.IMPORT_ENABLED, onStartup: env.IMPORT_ON_START_UP },
    scraper: { enabled: env.SCRAPER_ENABLED },
    cache: {
      neighborhoodsTtl: env.NEIGHBORHOODS_CACHE_TTL,
      neighborhoodsEnabled: env.NEIGHBORHOODS_CACHE_ENABLED,
    },
    search: { maxTimeMs: env.SEARCH_MAX_TIME_MS },
    reminders: { enabled: env.REMINDERS_ENABLED, maxAttempts: env.REMINDERS_MAX_ATTEMPTS },
    subscriptionsReconcile: { enabled: env.SUBSCRIPTIONS_RECONCILE_ENABLED },
    accountPurge: { enabled: env.ACCOUNT_PURGE_ENABLED },
    dataExport: { enabled: env.DATA_EXPORT_ENABLED },
    documentRetention: { enabled: env.DOCUMENT_RETENTION_ENABLED },
    supportMail: { enabled: env.SUPPORT_MAIL_JOB_ENABLED },
    digest: { enabled: env.DIGEST_ENABLED },
  };
}

// AR-42: the config module is the only reader of process.env.
export default registerAs(KEY, () => schedulerConfigFrom(validateEnv(process.env)));
