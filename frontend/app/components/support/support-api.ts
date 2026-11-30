// SPEC-009: the BFF paths and answers of the support page, validated where they enter it (AR-36
// describes them on the API side). SC-15: subjects and messages are rendered as text, never logged,
// never put in a URL, never reported.
import { z } from 'zod';

/** AR-35: the product's list page size. */
export const PAGE_SIZE = 20;

export const SUPPORT_API = {
  contact: '/api/support/contact',
  create: '/api/support',
  mine: (page: number) => `/api/support/mine?page=${page}&pageSize=${PAGE_SIZE}`,
  withdraw: (id: string) => `/api/support/mine/${encodeURIComponent(id)}/withdraw-data-access`,
} as const;

export const contactSchema = z.object({ email: z.string().min(1) });

export const REQUEST_STATUSES = ['open', 'closed'] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
export const DATA_ACCESS_STATES = ['not_given', 'allowed', 'withdrawn'] as const;
export type DataAccess = (typeof DATA_ACCESS_STATES)[number];

export const requestSummarySchema = z.object({
  id: z.string(),
  protocol: z.string(),
  subject: z.string(),
  createdAt: z.string(),
  status: z.enum(REQUEST_STATUSES),
  dataAccess: z.enum(DATA_ACCESS_STATES),
});
export type RequestSummary = z.infer<typeof requestSummarySchema>;

export const requestsPageSchema = z.object({
  items: z.array(requestSummarySchema),
  total: z.number(),
  page: z.number(),
  pageSize: z.number(),
});

export const createdRequestSchema = z.object({
  protocol: z.string(),
  /** False: stored, and the confirmation email is retried (BR-009-07). */
  confirmationSent: z.boolean(),
});
