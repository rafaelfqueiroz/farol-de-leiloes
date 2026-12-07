// SPEC-004 BR-004-17 / DL-004-05: a property record is never deleted, unavailable ones included
// (favorites, reminders, legal analyses and journeys refer to them); SPEC-005 BR-005-23: the page of
// an unavailable property stays reachable with its last known data, photos included. Issue #120
// removed the job that deleted them (AuctionCleanupService), so nothing may bring one back:
// Three rules, for every file in scope:
//   1. It calls or names no delete operation (deleteOne, deleteMany, findOneAndDelete, ..., also as a
//      bulkWrite operation key) and drops no collection (`drop()`, dropCollection, dropDatabase).
//   2. It deletes no stored file (`deleteFile`, `deleteObject(s)`). The photos, matrículas and
//      editais of a property outlive its availability.
//   3. It has no TTL index (`expires`, `expireAfterSeconds`), which would delete the record with no
//      code of ours running.
// In scope: every file of src/auctions/, and every other file that names the auction model or
// entity, or the collection ('auctions' as a string, or the AUCTIONS constant), migrations included.
// ALLOWED lists files exempt from rule 2 only, each with its reason. Rules 1 and 3 have no exemption.
// A source check of the application's own code (like admin-access-append-only.spec.ts); the data is
// also protected by BR-004-17's tests in the import itself.
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { join, relative } from 'path';
import * as ts from 'typescript';
import { parse } from './parsed-source.js';

const SRC = join(import.meta.dirname, '..', '..', 'src');

const DELETE_NAMES = new Set([
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
  'findByIdAndDelete',
  'findOneAndRemove',
  'findByIdAndRemove',
  'dropCollection',
  'dropDatabase',
]);
// `drop` is a common word: it counts only as a call (`drop(`, `x.drop(`), never as any identifier or string.
const CALLED_NAMES = new Set(['drop']);
const FILE_DELETE_NAMES = new Set([
  'deleteFile',
  'deleteObject',
  'deleteObjects',
  'DeleteObjectCommand',
  'DeleteObjectsCommand',
]);
const TTL_NAMES = new Set(['expires', 'expireAfterSeconds']);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts') ? [path] : [];
  });
}

/** Every identifier of the file whose name is in `names`, as `file:line name`. */
function uses(file: string, names: Set<string>, calledNames = new Set<string>()): string[] {
  return usesInSource(file, readFileSync(file, 'utf8'), names, calledNames);
}

/** `name(...)` or `x.name(...)`: the identifier is what is being called. */
function isCallee(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isCallExpression(parent)) return parent.expression === node;
  return (
    ts.isPropertyAccessExpression(parent) &&
    parent.name === node &&
    ts.isCallExpression(parent.parent) &&
    parent.parent.expression === parent
  );
}

function usesInSource(
  file: string,
  source: string,
  names: Set<string>,
  calledNames = new Set<string>(),
): string[] {
  const syntax = parse(file, source);
  const found: string[] = [];
  function visit(node: ts.Node): void {
    if (ts.isIdentifier(node) && calledNames.has(node.text) && isCallee(node)) {
      const { line } = syntax.getLineAndCharacterOfPosition(node.getStart(syntax));
      found.push(`${relative(SRC, file)}:${line + 1} ${node.text}()`);
    }
    if (ts.isIdentifier(node) && names.has(node.text)) {
      const { line } = syntax.getLineAndCharacterOfPosition(node.getStart(syntax));
      found.push(`${relative(SRC, file)}:${line + 1} ${node.text}`);
    }
    if (ts.isStringLiteralLike(node) && names.has(node.text)) {
      const { line } = syntax.getLineAndCharacterOfPosition(node.getStart(syntax));
      found.push(`${relative(SRC, file)}:${line + 1} '${node.text}'`);
    }
    ts.forEachChild(node, visit);
  }
  visit(syntax);
  return found;
}

// Files in scope that may delete a stored file, as `file (relative to src/) -> reason`. The exemption
// covers only the stored-file check: such a file still may not delete a record or have a TTL index.
// Nothing needs it today: the privacy export worker, which deletes export files, does not name the
// model or the collection, so it is not in scope.
const ALLOWED: Record<string, string> = {};

/** The stored-file deletes of `source`, unless `file` is in `allowed`. */
function fileDeletes(file: string, source: string, allowed: Record<string, string>): string[] {
  if (relative(SRC, file) in allowed) return [];
  return usesInSource(file, source, FILE_DELETE_NAMES);
}

const files = sourceFiles(SRC);
const auctionsDir = join(SRC, 'auctions');
const inAuctions = files.filter((file) => file.startsWith(auctionsDir));
// Outside src/auctions/, a file is in scope when it names the model or entity, or the collection:
// the string literal 'auctions' (`db.collection('auctions')`, `{ collection: 'auctions' }`) or the
// AUCTIONS constant, as the migrations do.
const MODEL_OR_COLLECTION = /\bAuctionEntity\b|AuctionDocument|['"]auctions['"]|\bAUCTIONS\b/;
const COLLECTION = /['"]auctions['"]|\bAUCTIONS\b/;
function namesAuctions(source: string): boolean {
  return MODEL_OR_COLLECTION.test(source);
}
const reaching = files.filter(
  (file) => !file.startsWith(auctionsDir) && COLLECTION.test(readFileSync(file, 'utf8')),
);
const namingTheModel = files.filter(
  (file) => !file.startsWith(auctionsDir) && namesAuctions(readFileSync(file, 'utf8')),
);

const scanned = [...inAuctions, ...namingTheModel];

describe('a property record and its files are never deleted (BR-004-17, DL-004-05, BR-005-23, #120)', () => {
  it('scans the places it is meant to scan', () => {
    expect(inAuctions.length).toBeGreaterThan(20);
    expect(namingTheModel.length).toBeGreaterThan(0);
  });

  it('scans the migrations that reach the auctions collection directly', () => {
    const scanned = reaching.map((file) => relative(SRC, file));
    expect(scanned).toContain('migrations/0012-auction-import-model.migration.ts');
    // a property value, not a collection() argument (BR-004-17)
    expect(scanned).toContain('migrations/0001-money-decimal128.migration.ts');
  });

  it('no file that touches the auction model deletes a record or drops a collection', () => {
    const offenders = scanned.flatMap((file) => uses(file, DELETE_NAMES, CALLED_NAMES));
    expect(offenders).toEqual([]);
  });

  it('nothing that touches the auction model or collection deletes a stored file, unless allowed', () => {
    const offenders = scanned.flatMap((file) =>
      fileDeletes(file, readFileSync(file, 'utf8'), ALLOWED),
    );
    expect(offenders).toEqual([]);
  });

  it('an allowed file is exempt only from the stored-file delete, never from the record or TTL checks', () => {
    const file = join(SRC, 'allowed.ts');
    const source = 'storage.deleteFile(key); model.deleteMany({}); const x = { expires: 1 };';
    const allowed = { 'allowed.ts': 'deletes export files only' };
    expect(fileDeletes(file, source, allowed)).toEqual([]);
    expect(fileDeletes(file, source, {})).toHaveLength(1);
    expect(usesInSource(file, source, DELETE_NAMES, CALLED_NAMES)).toHaveLength(1);
    expect(usesInSource(file, source, TTL_NAMES)).toHaveLength(1);
  });

  it('every allowed file still exists, is still scanned and still deletes a stored file', () => {
    const stale = Object.keys(ALLOWED).filter((name) => {
      const file = join(SRC, name);
      if (!scanned.includes(file)) return true;
      return usesInSource(file, readFileSync(file, 'utf8'), FILE_DELETE_NAMES).length === 0;
    });
    expect(
      stale,
      'remove these entries from ALLOWED: they are gone, out of scope or need no exemption',
    ).toEqual([]);
  });

  it('the file-delete check sees a batch delete', () => {
    const source =
      "client.send(new DeleteObjectsCommand({ Bucket: 'b', Delete: { Objects: [] } }));";
    expect(usesInSource(join(SRC, 'fixture.ts'), source, FILE_DELETE_NAMES)).toHaveLength(1);
  });

  it('the delete check flags `drop` only as a call, not as an identifier or a string', () => {
    const fixture = join(SRC, 'fixture.ts');
    expect(
      usesInSource(fixture, 'const drop = 1; const label = "drop";', DELETE_NAMES, CALLED_NAMES),
    ).toEqual([]);
    expect(
      usesInSource(fixture, "db.collection('auctions').drop();", DELETE_NAMES, CALLED_NAMES),
    ).toHaveLength(1);
    expect(usesInSource(fixture, 'drop();', DELETE_NAMES, CALLED_NAMES)).toHaveLength(1);
  });

  it('a source naming the collection as a property value is in scope and its delete is flagged', () => {
    const source = "run({ collection: 'auctions', op: (c) => c.deleteMany({}) });";
    expect(namesAuctions(source)).toBe(true);
    expect(usesInSource(join(SRC, 'fixture.ts'), source, DELETE_NAMES, CALLED_NAMES)).toHaveLength(
      1,
    );
    expect(namesAuctions('const route = "/leiloes";')).toBe(false);
  });

  it('no file that touches the auction model or collection has a TTL index', () => {
    const offenders = scanned.flatMap((file) => uses(file, TTL_NAMES));
    expect(offenders).toEqual([]);
  });
});
