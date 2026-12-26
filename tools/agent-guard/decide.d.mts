// Types for the plain-ESM agent guard, so the structural spec can import it under `strict`.
export interface GuardInput {
  /** The harness's name for the tool, such as "Bash" or "mcp__<server>__<tool>". */
  toolName?: string;
  /** Shell text, or an argument list that no shell splits again. */
  command?: string | string[];
  /** The checked-out branch, or how to find it for a folder relative to where the command starts. */
  currentBranch?: string | ((folder: string) => string);
  /**
   * Where a folder, relative to where the command starts, is in this repository: `''` for its root,
   * undefined outside it. Without it, the command starts at the root.
   */
  fromRoot?: (folder: string) => string | undefined;
  /**
   * The root of the repository of a folder relative to where the command starts, itself absolute or
   * relative to there. Empty when there is none. Without it, the command starts at the root.
   */
  repositoryRoot?: (folder: string) => string;
}
export type GuardDecision =
  | { allow: true }
  | {
      allow: false;
      /** The id of the rule that forbids it, such as "DV-18". */
      rule: string;
      /** What is refused, and what to do instead. */
      reason: string;
    };
export function decide(input: GuardInput): GuardDecision;
