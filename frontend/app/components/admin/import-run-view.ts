// SPEC-004 BR-004-27, BR-004-28: how an Import Run is read on screen. Codes in, catalogue keys
// out: no text of an exception, no technical detail (SC-15, AR-39).
import messages from '@/messages/pt-BR.json';
import type { ImportRun } from './import-runs-api';

type Catalogue = (typeof messages)['adminImports'];
export type OutcomeKey = keyof Catalogue['outcome'];
export type ReasonKey = keyof Catalogue['reasonText'];

const TONES = {
  RUNNING: 'neutral',
  SUCCESS: 'onTime',
  // the three that email the admins (BR-004-29)
  FAILED: 'late',
  REJECTED_LIST: 'late',
  NO_NEW_LIST: 'late',
  // a weekend or holiday with no list is not a failure (BR-004-03)
  NO_UPDATE: 'neutral',
  UNKNOWN: 'neutral',
} as const satisfies Record<OutcomeKey, 'neutral' | 'onTime' | 'late'>;

const known = <Key extends string>(table: object, key: string): key is Key =>
  Object.prototype.hasOwnProperty.call(table, key);

/** The result the run shows: "in progress" while it is not over, and a fallback for a new one. */
export function resultOf(run: Pick<ImportRun, 'outcome' | 'inProgress'>) {
  const key: OutcomeKey = run.inProgress
    ? 'RUNNING'
    : known<OutcomeKey>(TONES, run.outcome)
      ? run.outcome
      : 'UNKNOWN';
  return { key, tone: TONES[key] };
}

/** The list was applied, so the run has counts to show (BR-004-27). */
export const listApplied = (run: Pick<ImportRun, 'outcome'>) => run.outcome === 'SUCCESS';

/** A list was read, applied or not. */
export const listRead = (run: Pick<ImportRun, 'listGeneratedOn' | 'rowCount'>) =>
  run.listGeneratedOn !== null || run.rowCount > 0;

export interface RunReasons {
  /** `warning` for a run that applied its list or is not over; `error` for a failed day. */
  severity: 'error' | 'warning';
  /** The catalogue keys under `adminImports.reasonText`, in the order to read them. */
  keys: ReasonKey[];
}

/**
 * "Motivos da falha" of a run, or null when it has none to tell. A NO_UPDATE day is no failure
 * (BR-004-03). `blocked` is read with the outcome (BR-004-20): on an applied list (SUCCESS) the
 * detail collection was blocked, which no code of the run says; otherwise the list download was,
 * which is said first, with or without its code yet. A code the catalogue does not know reads as
 * `UNKNOWN`, and a sentence is said once.
 */
export function reasonsOf(
  run: Pick<ImportRun, 'outcome' | 'inProgress' | 'blocked' | 'failureReasons'>,
  textOf: (key: ReasonKey) => string,
): RunReasons | null {
  if (run.outcome === 'NO_UPDATE') return null;
  const severity = run.inProgress || run.outcome === 'SUCCESS' ? 'warning' : 'error';
  const keys: ReasonKey[] = [];
  if (run.blocked) keys.push(run.outcome === 'SUCCESS' ? 'COLLECTION_BLOCKED' : 'LIST_BLOCKED');
  // a day that ended well says first that these are the attempts before the one that worked
  if (run.outcome === 'SUCCESS' && run.failureReasons.length > 0) keys.push('EARLIER_ATTEMPTS');
  for (const code of run.failureReasons) {
    keys.push(known<ReasonKey>(messages.adminImports.reasonText, code) ? code : 'UNKNOWN');
  }
  const said = new Set<string>();
  const once = keys.filter((key) => {
    const text = textOf(key);
    if (said.has(text)) return false;
    said.add(text);
    return true;
  });
  if (once.length > 0) return { severity, keys: once };
  // a failed day with no code recorded still says something went wrong
  return severity === 'error' ? { severity, keys: ['UNKNOWN'] } : null;
}
