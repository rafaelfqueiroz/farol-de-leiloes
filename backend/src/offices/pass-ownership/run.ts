// `npm run offices:pass-ownership -- --to <e-mail> [--office <id>] [--confirm <code>]`
// (node dist/offices/pass-ownership/run.js): passes the ownership of an office to another of its members
// (SPEC-011 BR-011-43), in the database MONGODB_URI names, with the API's validated environment (AR-41).
// Without --confirm it is a dry run, which writes nothing. Like `npm run grant-admin`, it runs from the
// compiled output (`npm run build` first), so it also runs inside the production image. When it may be
// used, and each step: docs/runbooks/office-ownership.md.
//
// Exit code 0: done, already so, or a dry run that found no obstacle. 1: refused or failed. 2: the
// ownership passed, and a former owner's payment method is still being removed.
//
// SC-15: what the person checks has names, so it is written to the standard output and never through the
// Logger, which gets ids, outcomes and stable codes. Neither gets an address.
import 'reflect-metadata';
import { ConsoleLogger, type INestApplicationContext, Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { jobErrorCode } from '../../common/services/job-error-code.js';
import { EXIT, failureText, parsePassOwnershipArgs } from './pass-ownership.js';
import { PassOwnershipCommand } from './pass-ownership.command.js';
import { PassOwnershipRootModule } from './pass-ownership-root.module.js';

const logger = new Logger('OfficesPassOwnership');
const print = (text: string): void => {
  process.stdout.write(`\n${text}`);
};

/**
 * Starts in silence. Nest logs an error of the start with its message, and a driver's may quote the
 * connection string; and its own lines would stand between the person and what they have to check.
 */
async function start(): Promise<INestApplicationContext> {
  try {
    return await NestFactory.createApplicationContext(PassOwnershipRootModule, {
      logger: false,
      abortOnError: false,
    });
  } finally {
    Logger.overrideLogger(new ConsoleLogger());
  }
}

async function main(): Promise<number> {
  const args = parsePassOwnershipArgs(process.argv.slice(2));
  if (!args.ok) {
    logger.error(args.error);
    return EXIT.refused;
  }
  const app = await start();
  try {
    return await app.get(PassOwnershipCommand).run(args.request, print);
  } finally {
    // What was done is done, and the process ends here: a connection that does not close changes nothing.
    await app.close().catch(() => undefined);
  }
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    const code = jobErrorCode(error);
    logger.error(`offices:pass-ownership failed: ${code}`);
    print(failureText(code));
    process.exit(EXIT.refused);
  },
);
