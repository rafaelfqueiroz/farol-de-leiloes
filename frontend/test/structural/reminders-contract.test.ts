// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import messages from '@/messages/pt-BR.json';

// SPEC-007 DL-007-05, issue #251: a reminder is delivered by e-mail, by the notification
// preferences, so nothing in the frontend chooses a channel or sends one to /api/reminders; and
// (AR-28) nothing sends the legacy shape (`auctionId`, `scheduledAt`), which the API refuses with
// 400 since the contract step.
const ROOT = resolve(import.meta.dirname, '../..');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === 'node_modules' || name === '.next') return [];
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

const withoutComments = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

// every module that reaches the reminders API: through the context or by its path
const remindersCode = [...sources(join(ROOT, 'app')), ...sources(join(ROOT, 'lib'))]
  .map((file) => ({
    file: relative(ROOT, file),
    code: withoutComments(readFileSync(file, 'utf8')),
  }))
  .filter(
    ({ code }) =>
      code.includes('RemindersContext') ||
      code.includes('/api/reminders') ||
      code.includes('reminders.dialog'),
  );

describe('what the frontend sends to /api/reminders (DL-007-05, AR-28, #251)', () => {
  it('finds the modules that reach the reminders API', () => {
    const files = remindersCode.map(({ file }) => file);
    expect(files).toContain('app/contexts/RemindersContext.tsx');
    expect(files).toContain('app/components/reminders/ReminderDialog.tsx');
  });

  it.each([
    ['a channel', /\bchannel\b/i],
    ['the legacy scheduled time', /\bscheduledAt\b/],
    ['the legacy auction id', /\bauctionId\b/],
    ['the legacy status', /\bPENDING\b/],
  ])('has no module that mentions %s', (_name, pattern) => {
    const offenders = remindersCode
      .filter(({ code }) => pattern.test(code))
      .map(({ file }) => file);
    expect(offenders).toEqual([]);
  });

  it('has no channel or plan wording left in the reminders catalogue', () => {
    const text = JSON.stringify({ r: messages.reminders, b: messages.reminderButton });
    expect(text).not.toMatch(/canal|SMS|WhatsApp|Standard\/Premium|plano/i);
  });
});
