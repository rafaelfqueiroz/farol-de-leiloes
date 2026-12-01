// SPEC-005: Caixa writes a city or a neighborhood in upper case without accents ("SAO GONCALO DO
// AMARANTE"); people type it with both ("São Gonçalo do Amarante"). One function says how a typed
// text becomes Caixa's, shared by the search (old saved filters and URLs keep matching) and the AI
// search, so the two never drift.

/** Caixa's form of a text: accents stripped (NFD, combining marks), upper case, trimmed. */
export function toCaixaText(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().trim();
}

/**
 * The values a filter on a Caixa text matches: what was typed and its Caixa form, deduplicated, in
 * that order. Stored values are exact (BR-005-07); matching both forms keeps a value saved as typed
 * working, and a stored value that kept its accents.
 */
export function caixaTextForms(values: readonly string[]): string[] {
  return [...new Set(values.flatMap((value) => [value, toCaixaText(value)]))];
}
