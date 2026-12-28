// The Nest context of `npm run offices:pass-ownership` (run.ts): the same validated environment and
// database as the API (AR-41), on a connection that creates no collection and no index by itself.
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { MONGOOSE_READ_ONLY_START_OPTIONS } from '../../common/mongo/mongoose-root.js';
import { validateEnv } from '../../config/env.js';
import { PassOwnershipModule } from './pass-ownership.module.js';

@Module({
  imports: [
    // AR-41: the environment is validated as at the API's boot; an invalid one stops the run.
    ConfigModule.forRoot({ isGlobal: true, cache: true, validate: validateEnv }),
    MongooseModule.forRootAsync(MONGOOSE_READ_ONLY_START_OPTIONS),
    PassOwnershipModule,
  ],
})
export class PassOwnershipRootModule {}
