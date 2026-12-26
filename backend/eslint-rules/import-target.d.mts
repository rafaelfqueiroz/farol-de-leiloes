// Types for the plain-ESM helper, so the structural spec can import it under `strict`.
export const SRC: string;
export function srcPath(file: string): string;
export function targetOf(from: string, specifier: string): string | null;
