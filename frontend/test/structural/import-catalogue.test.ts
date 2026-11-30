// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { reasonsOf, resultOf, type ReasonKey } from '@/app/components/admin/import-run-view';
import messages from '@/messages/pt-BR.json';

// SPEC-004 BR-004-27, AR-39, SC-15: every result and every failure code the import records has a
// pt-BR text. The backend's lists are plain single-quoted literals, read here as text: a result or
// a code added there without a text here fails the build.
const backend = resolve(import.meta.dirname, '../../../backend/src/auctions');

function literals(file: string, name: string): string[] {
  const source = readFileSync(resolve(backend, file), 'utf8');
  const list = new RegExp(`${name}\\s*=\\s*\\[([\\s\\S]*?)\\]\\s*as const`).exec(source);
  if (!list?.[1]) throw new Error(`${name} not found in ${file}`);
  const body = list[1].replace(/\/\/.*$/gm, '');
  return [...body.matchAll(/'([A-Za-z][A-Za-z0-9_]*)'/g)].map((match) => match[1] as string);
}

const outcomes = literals('import-runs/import-run.ts', 'IMPORT_OUTCOMES');
const reasons = literals('domain/import-failure-reasons.ts', 'IMPORT_FAILURE_REASONS');
const texts = messages.adminImports.reasonText as Record<string, string>;
const labels = messages.adminImports.outcome as Record<string, string>;
/** The keys the page adds itself: no backend code carries them. */
const OWN_KEYS = ['COLLECTION_BLOCKED', 'EARLIER_ATTEMPTS', 'UNKNOWN'];

describe('Import Run results (BR-004-27)', () => {
  it('reads the backend list', () => {
    expect(outcomes).toContain('SUCCESS');
    expect(outcomes.length).toBeGreaterThanOrEqual(6);
  });

  it.each(outcomes)('%s has its own label and tone', (outcome) => {
    const { key } = resultOf({ outcome, inProgress: false });
    expect(key).toBe(outcome);
    expect(labels[key]).toBeTruthy();
  });

  it('has no label for a result that does not exist', () => {
    expect(Object.keys(labels).sort()).toEqual([...outcomes, 'UNKNOWN'].sort());
  });
});

describe('Import Run failure codes (BR-004-27, SC-15)', () => {
  it('reads the backend list', () => {
    expect(reasons.length).toBeGreaterThanOrEqual(31);
    expect(new Set(reasons).size).toBe(reasons.length);
  });

  it('has a pt-BR text for every code', () => {
    expect(reasons.filter((code) => !texts[code])).toEqual([]);
  });

  it('has no text for a code that does not exist', () => {
    const known = new Set([...reasons, ...OWN_KEYS]);
    expect(Object.keys(texts).filter((key) => !known.has(key))).toEqual([]);
  });

  it('shows no code and no technical detail in any text', () => {
    const technical = /[A-Z]+_[A-Z]|Error\b|HTTP|\b[1-5]\d\d\b|Exception/;
    expect(Object.values(texts).filter((text) => technical.test(text))).toEqual([]);
  });

  // The admin acts on these sentences. "Nothing changed" is said only where the day cannot have
  // applied anything: `endOfDay` gives these codes only when no list of the day began to be applied
  // (import-schedule.ts). A failed or interrupted apply writes in chunks, the unavailability sweep
  // included, and a block can end a day on which an earlier attempt had already written.
  it('claims that nothing changed only where the code guarantees it for the whole day', () => {
    const claims = /nada foi|nenhum (imóvel )?foi|continua valendo|não foi alterad|ficaram como/i;

    expect(
      Object.keys(texts)
        .filter((key) => claims.test(texts[key] as string))
        .sort(),
    ).toEqual(['LIST_UNREACHABLE', 'NO_ATTEMPT', 'NO_NEW_LIST']);
  });

  it('says that a failed apply may have left the catalogue incomplete', () => {
    expect(texts.APPLY_FAILED).toContain('pode ter ficado incompleta');
  });

  it('reads every code as itself and anything else as the fallback', () => {
    const keysOf = (code: string) =>
      reasonsOf(
        { outcome: 'FAILED', inProgress: false, blocked: false, failureReasons: [code] },
        (key: ReasonKey) => key,
      )?.keys;

    for (const code of reasons) expect(keysOf(code)).toEqual([code]);
    for (const other of ['MongoServerError', 'constructor', '__proto__']) {
      expect(keysOf(other)).toEqual(['UNKNOWN']);
    }
  });
});

describe('where the page lives (DESIGN.md §6)', () => {
  it('BR-004-28: /admin/imports is behind the sign-in guard and the admin check', () => {
    const page = resolve(
      import.meta.dirname,
      '../../app/(shell)/(authenticated)/admin/imports/page.tsx',
    );
    expect(readFileSync(page, 'utf8')).toContain('<RequireAdmin>');
  });
});
