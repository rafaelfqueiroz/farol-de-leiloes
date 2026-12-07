// SPEC-004 BR-004-22, SPEC-005 BR-005-28 (D-65), SC-07, SC-15, SC-18, SC-25: `GET
// /api/auctions/:code/matricula-link` at the HTTP level (Testcontainers MongoDB, the app's own
// setup and the production guards; only the JWT strategy, the R2 bucket and the SPEC-011/012
// access sources (FakeAccessSources) are stand-ins). Any
// signed-in account with a confirmed e-mail, whatever its plan or persona: 403 with an unconfirmed one, 401 without a token, 404 for a property with no
// private copy, 200 with a 60-second link; the access log holds a bare counter, never who asked, the property nor the link. The per-account limit is in auction-documents-throttle.spec.ts.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Injectable, type INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';
import { PassportStrategy } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { ExtractJwt, Strategy } from 'passport-jwt';
import request from 'supertest';
import { configureApp } from '../../src/app.setup.js';
import { AccessModule } from '../../src/access/access.module.js';
import { AccessContextFactory } from '../../src/access/access-context.js';
import { MEMBERSHIP_SOURCE } from '../../src/access/sources/membership.source.js';
import { OFFICE_PLAN_SOURCE } from '../../src/access/sources/office-plan.source.js';
import { AccessContextGuard } from '../../src/access/guards/access-context.guard.js';
import { JwtAuthGuard } from '../../src/auth/guards/jwt-auth.guard.js';
import { AuctionsService } from '../../src/auctions/auctions.service.js';
import { AuctionDocumentsController } from '../../src/auctions/documents/auction-documents.controller.js';
import { AuctionDocumentsService } from '../../src/auctions/documents/auction-documents.service.js';
import { applyMongooseDefaults } from '../../src/common/mongo/query-safety.js';
import { StorageService } from '../../src/storage/storage.service.js';
import { FakeCopyStorage } from '../fakes/fake-copy-storage.js';
import { FakeAccessSources } from '../fakes/fake-access-sources.js';
import { captureAllLogOutput } from '../support/logger-spy.js';
import { useTestDatabase } from '../support/test-database.js';
import { testConfigService, testEnv } from '../support/test-env.js';

const SECRET = 'documents-spec-secret-not-a-real-one';
const ADMIN_ID = '64b7f0000000000000000001';
const STANDARD_ID = '64b7f0000000000000000002';
const ADVISOR_ID = '64b7f0000000000000000003';
const KEY = 'private/auctions/0001/matricula/abcdef0123456789.pdf';

@Injectable()
class SpecJwtStrategy extends PassportStrategy(Strategy) {
  constructor() {
    super({ jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(), secretOrKey: SECRET });
  }

  validate(payload: { sub: string; isAdmin: boolean; emailVerified?: boolean }) {
    return {
      userId: payload.sub,
      isAdmin: payload.isAdmin,
      emailVerified: payload.emailVerified ?? true,
    };
  }
}

describe('GET /api/auctions/:code/matricula-link (integration)', () => {
  const db = useTestDatabase();
  const storage = new FakeCopyStorage();
  const properties = new Map<string, { matricula?: { storageKey?: string } }>();
  let app: INestApplication;
  let accessFactory: AccessContextFactory;
  let adminToken: string;
  let standardToken: string;
  let advisorToken: string;
  const sources = new FakeAccessSources();

  beforeAll(async () => {
    applyMongooseDefaults();
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, validate: () => testEnv() }),
        MongooseModule.forRoot(db.uri),
        JwtModule.register({ secret: SECRET }),
        AccessModule,
      ],
      controllers: [AuctionDocumentsController],
      providers: [
        AuctionDocumentsService,
        {
          provide: AuctionsService,
          useValue: { findDocumentByCode: async (code: string) => properties.get(code) ?? null },
        },
        { provide: StorageService, useValue: storage },
        SpecJwtStrategy,
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: AccessContextGuard },
        { provide: ConfigService, useValue: testConfigService() },
      ],
    })
      // AccessModule binds the sources itself: replace them where they are bound (TS-03)
      .overrideProvider(MEMBERSHIP_SOURCE)
      .useValue(sources)
      .overrideProvider(OFFICE_PLAN_SOURCE)
      .useValue(sources)
      .compile();
    accessFactory = moduleRef.get(AccessContextFactory);
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    const jwt = moduleRef.get(JwtService);
    adminToken = jwt.sign({ sub: ADMIN_ID, isAdmin: true });
    standardToken = jwt.sign({ sub: STANDARD_ID, isAdmin: false });
    advisorToken = jwt.sign({ sub: ADVISOR_ID, isAdmin: false });
    // a member of an office whose advisor plan is in effect (SPEC-012), the persona advisor
    sources.forAccount(ADVISOR_ID, {
      memberships: [{ officeId: 'office-advisor' }],
      officePlans: {
        'office-advisor': { advisorPlanActive: true, readOnly: false, entitlements: [] },
      },
    });
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    properties.clear();
    storage.privateFiles.clear();
    storage.linkRequests.length = 0;
    properties.set('0001', { matricula: { storageKey: KEY } });
    properties.set('0002', {});
    storage.privateFiles.set(KEY, {
      body: Buffer.from('%PDF-1.7'),
      contentType: 'application/pdf',
    });
  });

  const get = (code: string, token?: string) => {
    const req = request(app.getHttpServer()).get(`/api/auctions/${code}/matricula-link`);
    return token === undefined ? req : req.set('Authorization', `Bearer ${token}`);
  };

  it('answers 401 without a token and issues nothing', async () => {
    await get('0001').expect(401);
    expect(storage.linkRequests).toEqual([]);
  });

  it('answers 200 with a 60-second link to a signed-in account that is not an admin and has no office (BR-005-28, D-65)', async () => {
    const response = await get('0001', standardToken).expect(200);

    expect(response.body).toEqual({
      url: expect.stringContaining('X-Amz-Expires=60'),
      expiresInSeconds: 60,
    });
    expect(response.headers['cache-control']).toMatch(/no-store/);
    expect(storage.linkRequests).toHaveLength(1);
  });

  it('BR-005-05, BR-005-28: a confirmed member of an office with the advisor plan opens the matrícula on the same terms as the free account', async () => {
    // the premise: the real factory sees this account as an advisor, or the comparison proves nothing
    const context = await accessFactory.forAccount({ userId: ADVISOR_ID, isAdmin: false });
    expect(context.hasPersona('advisor')).toBe(true);
    const free = await get('0001', standardToken).expect(200);
    const advisor = await get('0001', advisorToken).expect(200);

    expect(advisor.body).toEqual({
      url: expect.stringContaining('X-Amz-Expires=60'),
      expiresInSeconds: 60,
    });
    expect(advisor.body.expiresInSeconds).toBe(free.body.expiresInSeconds);
    expect(advisor.headers['cache-control']).toBe(free.headers['cache-control']);
    expect(storage.linkRequests).toHaveLength(2);
    // the e-mail confirmation is still the one condition, for an advisor too
    const unconfirmed = new JwtService({ secret: SECRET }).sign({
      sub: ADVISOR_ID,
      isAdmin: false,
      emailVerified: false,
    });
    const refused = await get('0001', unconfirmed).expect(403);
    expect(refused.body).toMatchObject({ code: 'EMAIL_VERIFICATION_REQUIRED' });
    expect(storage.linkRequests).toHaveLength(2);
  });

  it('answers 403 EMAIL_VERIFICATION_REQUIRED to an account with an unconfirmed e-mail and signs nothing (BR-001-04, BR-005-28)', async () => {
    const unconfirmed = new JwtService({ secret: SECRET }).sign({
      sub: STANDARD_ID,
      isAdmin: false,
      emailVerified: false,
    });

    const response = await get('0001', unconfirmed).expect(403);

    expect(response.body).toMatchObject({ code: 'EMAIL_VERIFICATION_REQUIRED' });
    expect(storage.linkRequests).toEqual([]);
  });

  it('answers 404 AUCTION_NOT_FOUND to a signed-in account for an unknown code', async () => {
    const response = await get('9999', standardToken).expect(404);

    expect(response.body).toMatchObject({ code: 'AUCTION_NOT_FOUND' });
  });

  it.each(['0002', '9999'])(
    'answers 404 AUCTION_NOT_FOUND to an admin for %s: no private copy',
    async (code) => {
      const response = await get(code, adminToken).expect(404);

      expect(response.body).toMatchObject({ code: 'AUCTION_NOT_FOUND' });
      expect(storage.linkRequests).toEqual([]);
    },
  );

  it('answers 200 to an admin and to another account with a 60-second link, and logs a bare counter only', async () => {
    const capture = captureAllLogOutput();
    let first;
    let second;
    try {
      first = await get('0001', adminToken).expect(200);
      second = await get('0001', standardToken).expect(200);
    } finally {
      capture.restore();
    }

    expect(first.body).toEqual({
      url: expect.stringContaining('X-Amz-Expires=60'),
      expiresInSeconds: 60,
    });
    expect(second.body.expiresInSeconds).toBe(60);
    const text = capture.text();
    // the counter lives as long as the process, so earlier specs' links are already counted
    const counts = [...text.matchAll(/matricula\.link issued=(\d+)/g)].map((m) => Number(m[1]));
    expect(counts).toHaveLength(2);
    expect(counts[1]).toBe((counts[0] as number) + 1);
    for (const secret of [
      ADMIN_ID,
      STANDARD_ID,
      first.body.url,
      second.body.url,
      KEY,
      'private-files.example.test',
      'X-Amz',
    ]) {
      expect(text).not.toContain(secret);
    }
  });
});
