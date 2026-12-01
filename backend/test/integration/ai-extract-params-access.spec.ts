// #220 (PRD D-64, SPEC-006 BR-006-01 / BR-006-11, SC-04, SC-07): POST /api/ai/extract-params is a
// paid AI request, so it answers only a signed-in account on a Standard or Premium plan, and each
// account has its own limit. Through the real app (real guards, real JwtStrategy reading the role
// from the database on every request) with the throttler ENABLED (it stands down under
// NODE_ENV=test) and the model stubbed (TS-07): the stub is how the specs prove that a refusal
// never reaches the paid call.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getModelToken } from '@nestjs/mongoose';
import { type Model } from 'mongoose';
import request from 'supertest';
import { AiModule } from '../../src/ai/ai.module.js';
import { NlpService } from '../../src/ai/services/nlp.service.js';
import { UserEntity, type UserDocument } from '../../src/users/schemas/user.schema.js';
import { createAuthTestApp, type AuthTestApp } from '../support/auth-test-app.js';
import { useTestDatabase } from '../support/test-database.js';

const PASSWORD = 'correct horse battery';
const LIMIT = 3;

describe('natural-language search is for paying subscribers only (#220, D-64)', () => {
  const db = useTestDatabase();
  const nlp = { extractQueryParams: vi.fn() };
  let harness: AuthTestApp;
  let users: Model<UserDocument>;
  let counter = 0;

  const server = () => harness.app.getHttpServer() as Parameters<typeof request>[0];

  async function account(
    label: string,
    fields: Record<string, unknown> = {},
  ): Promise<{ Authorization: string }> {
    counter += 1;
    const email = `${label}-${counter}@example.test`;
    const registered = await request(server())
      .post('/api/auth/register')
      .send({ email, password: PASSWORD, name: 'Pessoa Ficticia', acceptTerms: true })
      .expect(201);
    const token = harness.mailbox.verificationEmails.find((sent) => sent.email === email)?.token;
    await request(server()).post('/api/auth/verify-email').send({ token }).expect(200);
    if (Object.keys(fields).length > 0) await users.updateOne({ email }, { $set: fields });
    return { Authorization: `Bearer ${registered.body.accessToken as string}` };
  }

  const extract = (as?: { Authorization: string }) => {
    const call = request(server())
      .post('/api/ai/extract-params')
      .send({ message: 'casa em Natal' });
    return as ? call.set(as) : call;
  };

  beforeAll(async () => {
    harness = await createAuthTestApp(
      db,
      [AiModule],
      {
        NODE_ENV: 'development',
        REMINDERS_ENABLED: 'false',
        AI_SEARCH_RATE_LIMIT: String(LIMIT),
        AI_SEARCH_RATE_WINDOW_MINUTES: '60',
      },
      (builder) => builder.overrideProvider(NlpService).useValue(nlp),
    );
    users = harness.moduleRef.get(getModelToken(UserEntity.name));
  });

  afterAll(async () => {
    await harness.app.close();
  });

  beforeEach(() => {
    nlp.extractQueryParams.mockReset().mockResolvedValue({ state: 'RN', city: 'Natal' });
  });

  it('refuses a visitor with 401 UNAUTHENTICATED and never asks the model', async () => {
    const res = await extract().expect(401);

    expect(res.body).toMatchObject({ code: 'UNAUTHENTICATED' });
    expect(nlp.extractQueryParams).not.toHaveBeenCalled();
  });

  it.each([
    ['a Free account', { role: 'free' }],
    ['an admin on no paid plan (BR-002-23)', { role: 'free', isAdmin: true }],
    ['a legacy admin role, which is no plan', { role: 'admin' }],
  ])('refuses %s with 403 PLAN_NOT_ALLOWED and never asks the model', async (_name, fields) => {
    const as = await account('gratis', fields);

    const res = await extract(as).expect(403);

    expect(res.body).toMatchObject({ code: 'PLAN_NOT_ALLOWED' });
    expect(nlp.extractQueryParams).not.toHaveBeenCalled();
  });

  it.each(['standard', 'premium'])(
    'answers a %s account with 201 and the parameters',
    async (role) => {
      const as = await account(role, { role });

      const res = await extract(as).expect(201);

      expect(res.body).toEqual({ state: 'RN', city: 'Natal' });
      expect(nlp.extractQueryParams).toHaveBeenCalledOnce();
    },
  );

  it('answers 429 TOO_MANY_REQUESTS past the limit, per account, without asking the model again', async () => {
    const first = await account('limite', { role: 'standard' });
    for (let i = 0; i < LIMIT; i += 1) await extract(first).expect(201);
    expect(nlp.extractQueryParams).toHaveBeenCalledTimes(LIMIT);

    const refused = await extract(first).expect(429);

    expect(refused.body).toEqual({ code: 'TOO_MANY_REQUESTS', context: {} });
    expect(nlp.extractQueryParams).toHaveBeenCalledTimes(LIMIT);

    // Another account (same origin, as behind the BFF) is not limited by the first one.
    const second = await account('outra', { role: 'premium' });
    await extract(second).expect(201);
  });

  it('does not count a refused request against the account (a Free account is not limited, only refused)', async () => {
    const as = await account('gratis-repetido', { role: 'free' });

    for (let i = 0; i < LIMIT + 2; i += 1) await extract(as).expect(403);
  });
});
