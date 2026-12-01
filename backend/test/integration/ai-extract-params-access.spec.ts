// #220 (PRD D-64, SPEC-006 BR-006-01 / BR-006-11, SC-04, SC-07): POST /api/ai/extract-params is a
// paid AI request, so it answers only a member of an office whose advisor plan is in effect or still
// in its grace period (SPEC-012, the `advisor` entitlement read on every request, BR-002-13/30),
// and each account has its own limit. The legacy `users.role` tier grants nothing. Through the real
// app (real guards, real AccessContext over the real subscription source) with the throttler
// ENABLED (it stands down under NODE_ENV=test) and the model stubbed (TS-07): the stub is how the
// specs prove that a refusal never reaches the paid call. SPEC-011 is not built, so a fake
// membership source and a fake client-link source stand in for the relationships.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getModelToken } from '@nestjs/mongoose';
import { type Model, Types } from 'mongoose';
import request from 'supertest';
import { AiModule } from '../../src/ai/ai.module.js';
import { NlpService } from '../../src/ai/services/nlp.service.js';
import type { ClientLink } from '../../src/access/sources/client-link.source.js';
import { CLIENT_LINK_SOURCE } from '../../src/access/sources/client-link.source.js';
import { MEMBERSHIP_SOURCE } from '../../src/access/sources/membership.source.js';
import {
  SubscriptionEntity,
  type SubscriptionDocument,
} from '../../src/subscriptions/schemas/subscription.schema.js';
import { UserEntity, type UserDocument } from '../../src/users/schemas/user.schema.js';
import { DAY } from '../fakes/fake-clock.js';
import { createAuthTestApp, type AuthTestApp } from '../support/auth-test-app.js';
import { useTestDatabase } from '../support/test-database.js';

const PASSWORD = 'correct horse battery';
const LIMIT = 3;
const GRACE_DAYS = 10;

interface Signed {
  headers: { Authorization: string };
  userId: string;
}

describe('natural-language search is for offices with the advisor plan (#220, D-64)', () => {
  const db = useTestDatabase();
  const nlp = { extractQueryParams: vi.fn() };
  /** SPEC-011 is not built: who is a member of which office, and whose client, per account. */
  const memberships = new Map<string, string[]>();
  const clientLinks = new Map<string, ClientLink[]>();
  let harness: AuthTestApp;
  let users: Model<UserDocument>;
  let subscriptions: Model<SubscriptionDocument>;
  let counter = 0;

  const server = () => harness.app.getHttpServer() as Parameters<typeof request>[0];

  async function account(label: string, fields: Record<string, unknown> = {}): Promise<Signed> {
    counter += 1;
    const email = `${label}-${counter}@example.test`;
    const registered = await request(server())
      .post('/api/auth/register')
      .send({ email, password: PASSWORD, name: 'Pessoa Ficticia', acceptTerms: true })
      .expect(201);
    const token = harness.mailbox.verificationEmails.find((sent) => sent.email === email)?.token;
    await request(server()).post('/api/auth/verify-email').send({ token }).expect(200);
    if (Object.keys(fields).length > 0) await users.updateOne({ email }, { $set: fields });
    const stored = await users.findOne({ email }).lean();
    return {
      headers: { Authorization: `Bearer ${registered.body.accessToken as string}` },
      userId: String(stored?._id),
    };
  }

  /** A subscription of an office, in the state the provider sync leaves it (SPEC-012). */
  async function officeWith(state: 'ACTIVE' | 'LAPSED', lapsedAgoMs?: number): Promise<string> {
    const officeId = new Types.ObjectId();
    const now = harness.clock.now();
    await subscriptions.collection.insertOne({
      officeId,
      buyerUserId: new Types.ObjectId(),
      planId: new Types.ObjectId(),
      planCode: 'escritorio-5',
      activeJourneyLimit: 5,
      status: state,
      cancelAtPeriodEnd: false,
      firstPaidAt: new Date(now.getTime() - 60 * DAY),
      ...(state === 'LAPSED' && lapsedAgoMs !== undefined
        ? { lapsedAt: new Date(now.getTime() - lapsedAgoMs) }
        : {}),
      createdAt: now,
      updatedAt: now,
    });
    return String(officeId);
  }

  async function memberOf(officeId: string, label = 'membro'): Promise<Signed> {
    const member = await account(label);
    memberships.set(member.userId, [officeId]);
    return member;
  }

  const extract = (as?: Signed, message = 'casa em Natal') => {
    const call = request(server()).post('/api/ai/extract-params').send({ message });
    return as ? call.set(as.headers) : call;
  };

  beforeAll(async () => {
    harness = await createAuthTestApp(
      db,
      [AiModule],
      {
        NODE_ENV: 'development',
        REMINDERS_ENABLED: 'false',
        SUBSCRIPTION_GRACE_DAYS: String(GRACE_DAYS),
        AI_SEARCH_RATE_LIMIT: String(LIMIT),
        AI_SEARCH_RATE_WINDOW_MINUTES: '60',
      },
      (builder) =>
        builder
          .overrideProvider(NlpService)
          .useValue(nlp)
          .overrideProvider(MEMBERSHIP_SOURCE)
          .useValue({
            activeMemberships: (id: string) =>
              Promise.resolve((memberships.get(id) ?? []).map((officeId) => ({ officeId }))),
          })
          .overrideProvider(CLIENT_LINK_SOURCE)
          .useValue({
            clientLinks: (id: string) => Promise.resolve(clientLinks.get(id) ?? []),
            hasJourneyAsInvestor: () => Promise.resolve(false),
          }),
    );
    users = harness.moduleRef.get(getModelToken(UserEntity.name));
    subscriptions = harness.moduleRef.get(getModelToken(SubscriptionEntity.name));
  });

  afterAll(async () => {
    await harness.app.close();
  });

  beforeEach(() => {
    memberships.clear();
    clientLinks.clear();
    nlp.extractQueryParams.mockReset().mockResolvedValue({ state: 'RN', city: 'Natal' });
  });

  it('refuses a visitor with 401 UNAUTHENTICATED and never asks the model', async () => {
    const res = await extract().expect(401);

    expect(res.body).toMatchObject({ code: 'UNAUTHENTICATED' });
    expect(nlp.extractQueryParams).not.toHaveBeenCalled();
  });

  it.each([['standard'], ['premium']])(
    'refuses an account with the legacy role %s and no office plan with 403 PLAN_NOT_ALLOWED',
    async (role) => {
      const as = await account('legado', { role });

      const res = await extract(as).expect(403);

      expect(res.body).toMatchObject({ code: 'PLAN_NOT_ALLOWED' });
      expect(nlp.extractQueryParams).not.toHaveBeenCalled();
    },
  );

  it('refuses an admin with no office with 403 PLAN_NOT_ALLOWED (BR-002-23)', async () => {
    const as = await account('admin', { isAdmin: true });

    const res = await extract(as).expect(403);

    expect(res.body).toMatchObject({ code: 'PLAN_NOT_ALLOWED' });
    expect(nlp.extractQueryParams).not.toHaveBeenCalled();
  });

  it('refuses an investor linked to a paying office, who is not a member, with 403', async () => {
    const officeId = await officeWith('ACTIVE');
    const investor = await account('investidor');
    clientLinks.set(investor.userId, [{ officeId, status: 'active' }]);

    const res = await extract(investor).expect(403);

    expect(res.body).toMatchObject({ code: 'PLAN_NOT_ALLOWED' });
    expect(nlp.extractQueryParams).not.toHaveBeenCalled();
  });

  it('answers a member of an office with an active advisor plan, with no plan tier, with 201', async () => {
    const member = await memberOf(await officeWith('ACTIVE'));

    const res = await extract(member).expect(201);

    expect(res.body).toEqual({ state: 'RN', city: 'Natal' });
    expect(nlp.extractQueryParams).toHaveBeenCalledOnce();
  });

  it('answers a member of an office in its grace period with 201, up to the last instant', async () => {
    const member = await memberOf(await officeWith('LAPSED', GRACE_DAYS * DAY - 1));

    await extract(member).expect(201);

    expect(nlp.extractQueryParams).toHaveBeenCalledOnce();
  });

  it.each([
    ['at the end of the grace period', GRACE_DAYS * DAY],
    ['after the grace period', (GRACE_DAYS + 1) * DAY],
  ])(
    'refuses a member of an office %s, now read-only, with 403 OFFICE_READ_ONLY',
    async (_when, lapsedAgo) => {
      const member = await memberOf(await officeWith('LAPSED', lapsedAgo));

      const res = await extract(member).expect(403);

      expect(res.body).toMatchObject({ code: 'OFFICE_READ_ONLY' });
      expect(nlp.extractQueryParams).not.toHaveBeenCalled();
    },
  );

  it('BR-006-11: refuses a description over the default maximum of 500 characters with 400, before the model', async () => {
    const member = await memberOf(await officeWith('ACTIVE'));

    const res = await extract(member, 'a'.repeat(501)).expect(400);

    expect(res.body).toEqual({ code: 'VALIDATION_FAILED', context: { fields: ['message'] } });
    expect(nlp.extractQueryParams).not.toHaveBeenCalled();
    await extract(member, 'a'.repeat(500)).expect(201);
  });

  it('answers 429 TOO_MANY_REQUESTS past the limit, per account, without asking the model again', async () => {
    const officeId = await officeWith('ACTIVE');
    const first = await memberOf(officeId, 'limite');
    for (let i = 0; i < LIMIT; i += 1) await extract(first).expect(201);
    expect(nlp.extractQueryParams).toHaveBeenCalledTimes(LIMIT);

    const refused = await extract(first).expect(429);

    expect(refused.body).toEqual({ code: 'TOO_MANY_REQUESTS', context: {} });
    expect(nlp.extractQueryParams).toHaveBeenCalledTimes(LIMIT);

    // Another account (same origin, as behind the BFF) is not limited by the first one.
    const second = await memberOf(officeId, 'outra');
    await extract(second).expect(201);
  });

  it('BR-006-11, SC-04: an over-length refusal counts against the limit, because the throttler runs before the length check', async () => {
    const member = await memberOf(await officeWith('ACTIVE'), 'sonda');
    for (let i = 0; i < LIMIT; i += 1) await extract(member, 'a'.repeat(501)).expect(400);

    const refused = await extract(member).expect(429);

    expect(refused.body).toEqual({ code: 'TOO_MANY_REQUESTS', context: {} });
    expect(nlp.extractQueryParams).not.toHaveBeenCalled();
  });

  it('does not count a refused request against the account (a refused account is not limited, only refused)', async () => {
    const as = await account('recusado', { role: 'premium' });

    for (let i = 0; i < LIMIT + 2; i += 1) await extract(as).expect(403);
  });
});
