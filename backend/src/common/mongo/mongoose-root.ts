// The one MongoDB connection setup, shared by the API (AppModule), the migrations entry point
// (MigrationsModule) and the operators' scripts, so all reach the database the validated environment
// names (AR-41).
import { ConfigModule, ConfigService } from '@nestjs/config';
import type { MongooseModuleAsyncOptions } from '@nestjs/mongoose';
import type { AppConfigService } from '../../config/env.js';
import { applyMongooseDefaults } from './query-safety.js';

const rootOptions = (config: AppConfigService) => {
  // SC-10: before the first query, so no filter is ever read with operators from a request.
  applyMongooseDefaults();
  return {
    uri: config.get('MONGODB_URI', { infer: true }),
    retryAttempts: 3,
  };
};

export const MONGOOSE_ROOT_OPTIONS: MongooseModuleAsyncOptions = {
  imports: [ConfigModule],
  inject: [ConfigService],
  useFactory: rootOptions,
};

/**
 * The same connection, for a script whose dry run must write nothing: by default Mongoose creates the
 * collection and the indexes of every model as soon as it connects. The migrations build both (AR-29).
 */
export const MONGOOSE_READ_ONLY_START_OPTIONS: MongooseModuleAsyncOptions = {
  ...MONGOOSE_ROOT_OPTIONS,
  useFactory: (config: AppConfigService) => ({
    ...rootOptions(config),
    autoCreate: false,
    autoIndex: false,
  }),
};
