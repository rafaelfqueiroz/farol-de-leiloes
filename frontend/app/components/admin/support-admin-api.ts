// SPEC-009 BR-009-10..BR-009-12: the BFF paths and answers of the admin's support screens,
// validated where they enter them (AR-36). SC-15: subjects, messages, names and addresses are
// rendered as text, never logged, never put in a page address, never reported.
import { z } from 'zod';
import { requestSummarySchema } from '@/app/components/support/support-api';

/** AR-35: the product's list page size. */
export const PAGE_SIZE = 20;

export const STATUS_FILTERS = ['open', 'closed', 'all'] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];

const one = (id: string) => `/api/admin/support-requests/${encodeURIComponent(id)}`;

export const ADMIN_SUPPORT_API = {
  list: (filter: StatusFilter, page: number) =>
    `/api/admin/support-requests?${filter === 'all' ? '' : `status=${filter}&`}page=${page}&pageSize=${PAGE_SIZE}`,
  detail: one,
  close: (id: string) => `${one(id)}/close`,
  grant: (id: string) => `${one(id)}/grant`,
} as const;

const requesterSchema = z.object({ name: z.string().nullable(), email: z.string().nullable() });

export const adminSummarySchema = requestSummarySchema.extend({ requester: requesterSchema });
export type AdminSummary = z.infer<typeof adminSummarySchema>;

export const adminPageSchema = z.object({
  items: z.array(adminSummarySchema),
  total: z.number(),
});

export const adminDetailSchema = adminSummarySchema.extend({
  message: z.string(),
  dataAccessWithdrawnAt: z.string().optional(),
  closedAt: z.string().optional(),
  closedByName: z.string().nullable(),
  /** This admin's own access, if any. */
  grant: z.object({ expiresAt: z.string() }).nullable(),
  /** Another admin's open access: who and until when. */
  otherGrant: z
    .object({ adminName: z.string().nullable(), openedAt: z.string(), expiresAt: z.string() })
    .nullable(),
});
export type AdminDetail = z.infer<typeof adminDetailSchema>;

export const openedGrantSchema = z.object({ expiresAt: z.string() });
