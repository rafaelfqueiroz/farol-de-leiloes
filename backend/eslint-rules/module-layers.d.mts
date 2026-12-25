// Types for the plain-ESM layers file, so the structural spec can import it under `strict`.
export interface ModuleLayer {
  name: string;
  modules: string[];
}
export const moduleLayers: ModuleLayer[];
