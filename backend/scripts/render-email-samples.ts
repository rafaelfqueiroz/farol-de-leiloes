// SPEC-008 part L: `npm run email:samples` writes sample .eml files of the product's e-mails, with
// fictitious data, to look at in a mail program. It sends nothing and reads no configuration
// (docs/runbooks/email-sending.md says how to check them).
//
//   npm run email:samples -- [--out <folder>] [--from <address>] [--to <address>]
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { Logger } from '@nestjs/common';
import { writeEmailSamples } from './email-samples/write.js';

const logger = new Logger('EmailSamples');

const { values } = parseArgs({
  options: { out: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' } },
});
// The default is inside dist-e2e/, which git ignores.
const out = values.out ?? join(import.meta.dirname, '..', 'email-samples');

for (const file of await writeEmailSamples({ ...values, out })) logger.log(`Wrote ${file}`);
logger.log('Nothing was sent');
