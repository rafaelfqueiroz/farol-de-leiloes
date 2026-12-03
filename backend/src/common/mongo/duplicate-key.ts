// MongoDB's duplicate-key error (E11000), read the same way everywhere: a unique index refused a
// second document. A race on a unique index is an expected outcome, never a 500 (AR-37).

/** Whether `error` is MongoDB's E11000. */
export function isDuplicateKey(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 11000;
}

/**
 * The key pattern of the index a duplicate-key error names (`{ userId: 1, nameKey: 1 }`), or
 * null when the driver gave none. Lets a caller tell which unique index refused the write.
 */
export function duplicateKeyPattern(error: unknown): Record<string, unknown> | null {
  if (!isDuplicateKey(error)) return null;
  const pattern = (error as { keyPattern?: unknown }).keyPattern;
  return pattern && typeof pattern === 'object' ? (pattern as Record<string, unknown>) : null;
}
