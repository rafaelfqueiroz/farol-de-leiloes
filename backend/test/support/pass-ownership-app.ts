// SPEC-011 BR-011-43: the context of `npm run offices:pass-ownership` on a spec's own database, as the
// script starts it: another process than the API, with a connection of its own. Only the environment,
// the clock and the payment provider are the tests' (TS-06, TS-07).
import { ConfigModule } from '@nestjs/config';
import { getConnectionToken, MongooseModule } from '@nestjs/mongoose';
import { Test, type TestingModule, type TestingModuleBuilder } from '@nestjs/testing';
import type { Connection } from 'mongoose';
import { Clock } from '../../src/common/clock/clock.js';
import { MONGOOSE_READ_ONLY_START_OPTIONS } from '../../src/common/mongo/mongoose-root.js';
import { PassOwnershipCommand } from '../../src/offices/pass-ownership/pass-ownership.command.js';
import { PassOwnershipModule } from '../../src/offices/pass-ownership/pass-ownership.module.js';
import {
  type ExitCode,
  type PassOwnershipRequest,
} from '../../src/offices/pass-ownership/pass-ownership.js';
import { PaymentGateway } from '../../src/payments/payment-gateway.js';
import type { FakePaymentGateway } from '../fakes/fake-payment-gateway.js';
import type { TestDatabase } from './test-database.js';
import { testEnv } from './test-env.js';

export interface PassOwnershipApp {
  readonly moduleRef: TestingModule;
  readonly connection: Connection;
  /** One run of the script: its exit code, and what it wrote to the standard output. */
  run(request: PassOwnershipRequest): Promise<{ code: ExitCode; text: string }>;
  close(): Promise<void>;
}

export async function createPassOwnershipApp(
  db: TestDatabase,
  { clock, gateway }: { clock: Clock; gateway: FakePaymentGateway },
  customize: (builder: TestingModuleBuilder) => TestingModuleBuilder = (builder) => builder,
): Promise<PassOwnershipApp> {
  const moduleRef = await customize(
    Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          validate: () => testEnv({ MONGODB_URI: db.uri }),
        }),
        MongooseModule.forRootAsync(MONGOOSE_READ_ONLY_START_OPTIONS),
        PassOwnershipModule,
      ],
    })
      .overrideProvider(Clock)
      .useValue(clock)
      .overrideProvider(PaymentGateway)
      .useValue(gateway),
  ).compile();
  await moduleRef.init();
  const connection = moduleRef.get<Connection>(getConnectionToken());
  // What Mongoose does for each model when it connects: nothing, for this script.
  await Promise.all(Object.values(connection.models).map((model) => model.init()));
  const command = moduleRef.get(PassOwnershipCommand, { strict: false });
  return {
    moduleRef,
    connection,
    async run(request) {
      const printed: string[] = [];
      const code = await command.run(request, (text) => void printed.push(text));
      return { code, text: printed.join('\n') };
    },
    close: () => moduleRef.close(),
  };
}

/** Every collection of the database with its indexes and documents: what "wrote nothing" compares. */
export async function wholeDatabase(connection: Connection): Promise<Record<string, unknown>> {
  if (!connection.db) throw new Error('connection has no db');
  const found: Record<string, unknown> = {};
  const collections = await connection.db.listCollections().toArray();
  for (const { name } of collections.sort((a, b) => a.name.localeCompare(b.name))) {
    const collection = connection.db.collection(name);
    found[name] = {
      indexes: await collection.indexes(),
      documents: await collection.find().sort({ _id: 1 }).toArray(),
    };
  }
  return found;
}
