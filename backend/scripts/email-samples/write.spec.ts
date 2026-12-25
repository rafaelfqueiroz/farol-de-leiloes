// SPEC-008 part L: the sample .eml files a person opens in a mail program to check the layouts.
// Fictitious data only (TS-27), and nothing is sent: nodemailer composes into memory.
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeEmailSamples } from './write.js';

const FILES = [
  'import-alert-blocked-collection.eml',
  'import-alert-failed.eml',
  'import-alert-no-new-list.eml',
  'import-alert-rejected-list.eml',
];

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'email-samples-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const read = (name: string) => readFile(join(dir, name), 'utf8');

describe('writeEmailSamples', () => {
  it('writes one import alert per outcome into the folder it is given, made if absent', async () => {
    const out = join(dir, 'new-folder');

    const written = await writeEmailSamples({ out });

    expect((await readdir(out)).sort()).toEqual(FILES);
    expect(written.sort()).toEqual(FILES.map((name) => join(out, name)));
  });

  it('writes whole messages: HTML and text in UTF-8, CRLF lines, fictitious addresses, no reply address', async () => {
    await writeEmailSamples({ out: dir });

    for (const name of FILES) {
      const eml = await read(name);
      expect(eml).toContain('Content-Type: multipart/alternative');
      expect(eml).toContain('Content-Type: text/plain; charset=utf-8');
      expect(eml).toContain('Content-Type: text/html; charset=utf-8');
      expect(eml.replaceAll('\r\n', '')).not.toContain('\n');
      expect(eml).toMatch(/^From: .*<avisos@farol\.example\.test>\r$/m);
      expect(eml).toMatch(/^To: admin@example\.test\r$/m);
      expect(eml).toMatch(/^Subject: /m);
      expect(eml).not.toMatch(/^Reply-To:/m);
    }
  });

  it('takes the sender and the recipient of the person who will send one', async () => {
    await writeEmailSamples({
      out: dir,
      from: 'remetente@example.test',
      to: 'destinatario@example.test',
    });

    const eml = await read('import-alert-failed.eml');
    expect(eml).toMatch(/^From: remetente@example\.test\r$/m);
    expect(eml).toMatch(/^To: destinatario@example\.test\r$/m);
  });
});
