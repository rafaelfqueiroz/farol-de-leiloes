// "Voltar para a busca" shows the search again. The terms are personal data, so they never go in
// the page address or the browser's storage (SC-15): they are kept in memory only, for the admin
// who typed them, and are gone with the page load.

export interface LastSearch {
  adminId: string;
  terms: string;
  page: number;
}

let last: LastSearch | null = null;

export function rememberSearch(search: LastSearch): void {
  last = search;
}

/** The last search of this admin, or null (another account never sees it). */
export function lastSearchOf(adminId: string): LastSearch | null {
  return last?.adminId === adminId ? last : null;
}

export function forgetSearch(): void {
  last = null;
}
