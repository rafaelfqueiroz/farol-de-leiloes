// HTTP contract of POST /api/ai/extract-params (TESTING §2): offices with the advisor plan only
// (#220, D-64), validates the message, and answers the parameters with prices as money strings
// (AR-17), with NlpService stubbed so no LLM is called (TS-07).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { AiSearchThrottlerGuard } from './ai-throttler.module.js';
import { AiController } from './ai.controller.js';
import { NlpService } from './services/nlp.service.js';
import { Decimal } from '../common/money/money.js';
import { ADVISOR_ENTITLEMENT } from '../subscriptions/domain/office-plan-state.js';
import { fakeAccessSources } from '../../test/fakes/fake-access-sources.js';
import businessConfig from '../config/business.config.js';
import { createHttpApp } from '../../test/support/http-app.js';

const MAX_LENGTH = 100;

describe('AiController over HTTP', () => {
  const nlp = { extractQueryParams: vi.fn() };
  let app: INestApplication;

  beforeAll(async () => {
    app = await createHttpApp(
      {
        imports: [ThrottlerModule.forRoot({ throttlers: [{ ttl: 60_000, limit: 1000 }] })],
        controllers: [AiController],
        providers: [
          { provide: NlpService, useValue: nlp },
          AiSearchThrottlerGuard,
          { provide: businessConfig.KEY, useValue: { aiSearch: { maxLength: MAX_LENGTH } } },
        ],
      },
      {
        // The signed-in user is a member of an office whose advisor plan is in effect (SPEC-012).
        access: fakeAccessSources({
          memberships: [{ officeId: 'office-a' }],
          officePlans: {
            'office-a': {
              advisorPlanActive: true,
              readOnly: false,
              entitlements: [ADVISOR_ENTITLEMENT],
            },
          },
        }),
      },
    );
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    nlp.extractQueryParams.mockResolvedValue({
      state: 'RN',
      city: 'Natal',
      maxPrice: new Decimal('300000'),
      page: 2,
    });
  });

  it('answers the extracted parameters, a price as a reais string and absent ones omitted', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/ai/extract-params')
      .send({ message: 'casas em Natal até 300 mil' })
      .expect(201);

    expect(nlp.extractQueryParams).toHaveBeenCalledWith('casas em Natal até 300 mil');
    expect(res.body).toEqual({ state: 'RN', city: 'Natal', maxPrice: '300000.00', page: 2 });
  });

  it.each([
    ['an empty message', { message: '' }],
    ['a message that is not text', { message: 42 }],
    ['no message', {}],
  ])('refuses %s with 400 before the model is asked', async (_name, body) => {
    await request(app.getHttpServer()).post('/api/ai/extract-params').send(body).expect(400);

    expect(nlp.extractQueryParams).not.toHaveBeenCalled();
  });

  it('BR-006-11: refuses a description over the maximum length with 400 VALIDATION_FAILED, before the model is asked', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/ai/extract-params')
      .send({ message: 'a'.repeat(MAX_LENGTH + 1) })
      .expect(400);

    expect(res.body).toEqual({ code: 'VALIDATION_FAILED', context: { fields: ['message'] } });
    expect(nlp.extractQueryParams).not.toHaveBeenCalled();
  });

  it('BR-006-11: accepts a description of exactly the maximum length', async () => {
    await request(app.getHttpServer())
      .post('/api/ai/extract-params')
      .send({ message: 'a'.repeat(MAX_LENGTH) })
      .expect(201);

    expect(nlp.extractQueryParams).toHaveBeenCalledOnce();
  });

  it('BR-006-11: counts the maximum in characters, not UTF-16 units: N emoji pass, N+1 are refused', async () => {
    // One emoji is one character and two UTF-16 units, so its length is 2 * N.
    await request(app.getHttpServer())
      .post('/api/ai/extract-params')
      .send({ message: '🏠'.repeat(MAX_LENGTH) })
      .expect(201);
    expect(nlp.extractQueryParams).toHaveBeenCalledOnce();

    await request(app.getHttpServer())
      .post('/api/ai/extract-params')
      .send({ message: '🏠'.repeat(MAX_LENGTH + 1) })
      .expect(400);
    expect(nlp.extractQueryParams).toHaveBeenCalledOnce();
  });

  it('#220, D-64: refuses an account with no office plan with 403 PLAN_NOT_ALLOWED before the model is asked', async () => {
    const none = await createHttpApp({
      imports: [ThrottlerModule.forRoot({ throttlers: [{ ttl: 60_000, limit: 1000 }] })],
      controllers: [AiController],
      providers: [
        { provide: NlpService, useValue: nlp },
        AiSearchThrottlerGuard,
        { provide: businessConfig.KEY, useValue: { aiSearch: { maxLength: MAX_LENGTH } } },
      ],
    });
    try {
      const res = await request(none.getHttpServer())
        .post('/api/ai/extract-params')
        .send({ message: 'casas em Natal' })
        .expect(403);

      expect(res.body).toMatchObject({ code: 'PLAN_NOT_ALLOWED' });
      expect(nlp.extractQueryParams).not.toHaveBeenCalled();
    } finally {
      await none.close();
    }
  });
});
