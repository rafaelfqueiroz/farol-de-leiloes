// SPEC-009 BR-009-13..BR-009-21: the BFF paths and answers of account administration, validated
// where they enter the screens (AR-36). SC-15: names, emails, phones, reasons and search terms are
// rendered as text, never logged, never put in a page address, never reported.
import { z } from 'zod';
import { singleLine } from '@/lib/forms/support-request-form';

/** AR-35: the product's list page size. */
export const PAGE_SIZE = 20;

const record = (id: string) => `/api/admin/accounts/${encodeURIComponent(id)}`;

export const ACCOUNTS_API = {
  search: (terms: string, page: number) =>
    `/api/admin/accounts?${new URLSearchParams({ q: terms, page: String(page), pageSize: String(PAGE_SIZE) })}`,
  record,
  deactivate: (id: string) => `${record(id)}/deactivate`,
  reactivate: (id: string) => `${record(id)}/reactivate`,
  close: (id: string) => `${record(id)}/close`,
} as const;

/** BR-009-13: no search of fewer than 3 characters, none of more than 100. */
export const SEARCH_LENGTH = { min: 3, max: 100 } as const;
/** BR-009-15, BR-009-17: the reason of a deactivation, and the optional note of a reactivation. */
export const REASON_LENGTH = { min: 3, max: 500 } as const;
export const NOTE_MAX = 500;

/** The length the API will measure for the search terms (it normalises them first). */
export function searchTermsLength(typed: string): number {
  return singleLine(typed.normalize('NFKC')).length;
}

export const ACCOUNT_STATUSES = ['active', 'deactivated', 'closed'] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export const accountSummarySchema = z.object({
  id: z.string(),
  name: z.string().nullable(),
  email: z.string().nullable(),
  status: z.enum(ACCOUNT_STATUSES),
  createdAt: z.string(),
});
export type AccountSummary = z.infer<typeof accountSummarySchema>;

export const accountsPageSchema = z.object({
  items: z.array(accountSummarySchema),
  total: z.number(),
});

export const PERSONAS = ['searcher', 'advisor', 'investor', 'self_advised'] as const;
export const SUBSCRIPTION_STATUSES = [
  'PENDING',
  'ACTIVE',
  'PAST_DUE',
  'CANCELING',
  'LAPSED',
] as const;

export const historyEntrySchema = z.object({
  action: z.enum(['deactivated', 'reactivated', 'closed']),
  adminName: z.string().nullable(),
  /** '' when none was written; null when it was removed because the account was deleted (BR-010-15). */
  reason: z.string().nullable(),
  at: z.string(),
});
export type HistoryEntry = z.infer<typeof historyEntrySchema>;

export const accountRecordSchema = accountSummarySchema.extend({
  phone: z.string().nullable(),
  signInMethods: z.array(z.enum(['password', 'google'])),
  emailConfirmed: z.boolean(),
  personas: z.array(z.string()),
  offices: z.array(z.object({ id: z.string(), name: z.string() })),
  plan: z.object({ code: z.string(), status: z.string() }).nullable(),
  history: z.array(historyEntrySchema),
});
export type AccountRecord = z.infer<typeof accountRecordSchema>;

/**
 * BR-009-22: a subscription that has not lapsed, as far as the record shows it. The record carries the
 * one plan chosen for display, which never is a `PENDING` one today and may hide another subscription
 * once offices are listed, so this is a warning and not a guarantee. Closing the account does not
 * cancel the subscription (no billing step runs on closure, #320), so the dialog warns the admin to
 * cancel the charge first.
 */
const LIVE_SUBSCRIPTION = ['PENDING', 'ACTIVE', 'PAST_DUE', 'CANCELING'] as const;
export function hasLiveSubscription(plan: { status: string } | null): boolean {
  return plan !== null && LIVE_SUBSCRIPTION.some((status) => status === plan.status);
}

/** BR-010-15: the day the personal data is erased by at the latest, 30 days after the closure. */
export const ERASURE_DAYS = 30;

/** BR-009-22: whether an admin closed the account (its history has the closure), and when. */
export function closureByAdmin(history: readonly HistoryEntry[]): HistoryEntry | undefined {
  return history.find((entry) => entry.action === 'closed');
}
