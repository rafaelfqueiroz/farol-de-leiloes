// AR-15 / AR-29: replacing or dropping an index from a migration, the way 0018 first did it for the
// reminders' unique index, made reusable for every later migration (0019 on). 0018 keeps its own
// copy: an applied migration is never edited (forward-only, DEVELOPMENT §6).
//
// MongoDB has no in-place change of a partial filter, so an index whose keys stay and whose filter
// changes is replaced BUILD FIRST, SWAP SECOND: the new index is built under a temporary name beside
// the old one (a conflict that remains fails the build and leaves the old index untouched); only
// once a temporary stands is the old one dropped, then the index built under its own name and the
// temporary dropped LAST. A temporary left by a run that died is the guard of the next run: it is
// reused, never dropped before the named index stands, so at every moment at least one of the old,
// the temporary and the new unique index exists. A failed build is raised naming the index only:
// the server's message carries the key values of the conflicting documents (SC-15).
//
// `dropIndex` is allowed here and in 0018 only (test/structural/admin-access-append-only.spec.ts,
// DROP_INDEX_ALLOWED); the two append-only collections are never named.
import { isDeepStrictEqual } from 'node:util';
import type { mongo } from 'mongoose';

/** An index with the name it is known by (the swap needs the name). */
export type NamedIndex = mongo.IndexDescription & { readonly name: string };

/** The server's "ns not found": a collection never created has no indexes. */
function isNamespaceNotFound(error: unknown): boolean {
  const { code, codeName } = (error ?? {}) as { code?: unknown; codeName?: unknown };
  return code === 26 || codeName === 'NamespaceNotFound';
}

/** The collection's indexes; none when the collection does not exist yet. */
export async function indexesOf(
  collection: mongo.Collection,
): Promise<mongo.IndexDescriptionInfo[]> {
  try {
    return await collection.indexes();
  } catch (error) {
    if (isNamespaceNotFound(error)) return [];
    throw error;
  }
}

/**
 * Builds one index. A duplicate-key failure of the build carries the key values of a document in
 * its message, so it is raised naming only the index (SC-15).
 */
export async function buildIndex(collection: mongo.Collection, index: NamedIndex): Promise<void> {
  try {
    await collection.createIndexes([index]);
  } catch (error) {
    const { code, message } = error as { code?: unknown; message?: unknown };
    if (code !== 11000 && !/E11000|dup key/.test(String(message))) throw error;
    throw new Error(`E11000 building ${index.name}`);
  }
}

/**
 * Replaces the index named `index.name` when its partial filter is not `index`'s; true when it did.
 * `temporary` has the same keys under another name AND another filter (the server refuses equal
 * keys and options under two names, normalising equivalent spellings such as `$eq`), selecting the
 * same documents. See the header for the order and why.
 */
export async function replaceIndexBuildFirst(
  collection: mongo.Collection,
  index: NamedIndex,
  temporary: NamedIndex,
): Promise<boolean> {
  const present = await indexesOf(collection);
  const existing = present.find((candidate) => candidate.name === index.name);
  const temporaryStands = present.some((candidate) => candidate.name === temporary.name);
  if (
    existing &&
    isDeepStrictEqual(existing['partialFilterExpression'], index.partialFilterExpression)
  ) {
    if (temporaryStands) await collection.dropIndex(temporary.name);
    return false;
  }
  if (!temporaryStands) await buildIndex(collection, temporary);
  if (existing) await collection.dropIndex(index.name);
  await buildIndex(collection, index);
  await collection.dropIndex(temporary.name);
  return true;
}

/** Drops the index of this name if it exists (an absent collection has none); true when it did. */
export async function dropIndexIfPresent(
  collection: mongo.Collection,
  name: string,
): Promise<boolean> {
  const present = await indexesOf(collection);
  if (!present.some((index) => index.name === name)) return false;
  await collection.dropIndex(name);
  return true;
}
