// SPEC-005 BR-005-28 (D-65), SC-04, SC-07: the matrícula link is limited per ACCOUNT (the limit is
// MATRICULA_LINK_RATE_LIMIT in each MATRICULA_LINK_RATE_WINDOW_MINUTES), not per address: behind the
// BFF every visitor shares one address. The throttler is enabled here (it stands down under
// NODE_ENV=test), over Testcontainers MongoDB and the production guards.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
import { AccessContextGuard } from '../../src/access/guards/access-context.guard.js';
import { JwtAuthGuard } from '../../src/auth/guards/jwt-auth.guard.js';
import { AuctionsService } from '../../src/auctions/auctions.service.js';
import { AuctionDocumentsController } from '../../src/auctions/documents/auction-documents.controller.js';
import {
  AuctionDocumentsThrottlerModule,
  MatriculaLinkThrottlerGuard,
} from '../../src/auctions/documents/auction-documents-throttler.module.js';
import { AuctionDocumentsService } from '../../src/auctions/documents/auction-documents.service.js';
import { applyMongooseDefaults } from '../../src/common/mongo/query-safety.js';
import { StorageService } from '../../src/storage/storage.service.js';
import { FakeCopyStorage } from '../fakes/fake-copy-storage.js';
import { useTestDatabase } from '../support/test-database.js';
import { testConfigService, testEnv } from '../support/test-env.js';

const SECRET = 'documents-throttle-secret-not-a-real-one';
const LIMIT = 3;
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

describe('GET /api/auctions/:code/matricula-link limit (integration)', () => {
  const db = useTestDatabase();
  const storage = new FakeCopyStorage();
  let app: INestApplication;
  let jwt: JwtService;

  beforeAll(async () => {
    applyMongooseDefaults();
    // The throttler stands down under NODE_ENV=test, so this spec boots as development.
    const env = { NODE_ENV: 'development', MATRICULA_LINK_RATE_LIMIT: String(LIMIT) };
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, validate: () => testEnv(env) }),
        MongooseModule.forRoot(db.uri),
        JwtModule.register({ secret: SECRET }),
        AccessModule,
        AuctionDocumentsThrottlerModule,
      ],
      controllers: [AuctionDocumentsController],
      providers: [
        AuctionDocumentsService,
        MatriculaLinkThrottlerGuard,
        {
          provide: AuctionsService,
          useValue: { findDocumentByCode: async () => ({ matricula: { storageKey: KEY } }) },
        },
        { provide: StorageService, useValue: storage },
        SpecJwtStrategy,
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: AccessContextGuard },
        { provide: ConfigService, useValue: testConfigService(env) },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    jwt = moduleRef.get(JwtService);
    storage.privateFiles.set(KEY, {
      body: Buffer.from('%PDF-1.7'),
      contentType: 'application/pdf',
    });
  });

  afterAll(async () => {
    await app.close();
  });

  const get = (token: string) =>
    request(app.getHttpServer())
      .get('/api/auctions/0001/matricula-link')
      .set('Authorization', `Bearer ${token}`);

  it('answers 429 TOO_MANY_REQUESTS past the limit, per account and not per address (SC-04, BR-005-28)', async () => {
    const heavy = jwt.sign({ sub: '64b7f0000000000000000011', isAdmin: false });
    const other = jwt.sign({ sub: '64b7f0000000000000000012', isAdmin: false });
    for (let i = 0; i < LIMIT; i += 1) await get(heavy).expect(200);

    const refused = await get(heavy).expect(429);

    expect(refused.body).toMatchObject({ code: 'TOO_MANY_REQUESTS' });
    // another account, from the very same address, still has its own share
    await get(other).expect(200);
  });

  it('does not count an unconfirmed account’s refusals against its limit (BR-001-04, SC-04)', async () => {
    const id = '64b7f0000000000000000013';
    const unconfirmed = jwt.sign({ sub: id, isAdmin: false, emailVerified: false });
    const confirmed = jwt.sign({ sub: id, isAdmin: false });
    for (let i = 0; i < LIMIT + 2; i += 1) {
      const refused = await get(unconfirmed).expect(403);
      expect(refused.body).toMatchObject({ code: 'EMAIL_VERIFICATION_REQUIRED' });
    }

    // once confirmed, the account still has its whole share
    for (let i = 0; i < LIMIT; i += 1) await get(confirmed).expect(200);
    await get(confirmed).expect(429);
  });

  it('answers 401, not a shared address counter, without a token (SC-07)', async () => {
    await request(app.getHttpServer()).get('/api/auctions/0001/matricula-link').expect(401);
  });
});
