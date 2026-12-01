// SPEC-005 BR-005-28 (D-65), SC-04: boots the matrícula link route over Testcontainers MongoDB, the
// production guards and the throttler ENABLED (it stands down under NODE_ENV=test). Every call boots
// an app with its own throttler storage (one ThrottlerStorageService per module instance, so apps do
// not share counters, even inside one worker). What a spec file shares is its one app: every request
// comes from the same client address (::1), so once a test spends the address limit, the later tests
// of that app are refused too. A spec file therefore boots one app per limit it tries.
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
import { testConfigService, testEnv } from '../support/test-env.js';

const SECRET = 'documents-throttle-secret-not-a-real-one';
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

export async function bootApp(
  db: { uri: string },
  storage: FakeCopyStorage,
  limits: { account: number; origin: number },
) {
  applyMongooseDefaults();
  // The throttler stands down under NODE_ENV=test, so this spec boots as development.
  const env = {
    NODE_ENV: 'development',
    MATRICULA_LINK_RATE_LIMIT: String(limits.account),
    MATRICULA_LINK_ORIGIN_RATE_LIMIT: String(limits.origin),
  };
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
  const app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  storage.privateFiles.set(KEY, { body: Buffer.from('%PDF-1.7'), contentType: 'application/pdf' });
  return { app, jwt: moduleRef.get(JwtService) };
}

export const getWith = (app: INestApplication, token: string) =>
  request(app.getHttpServer())
    .get('/api/auctions/0001/matricula-link')
    .set('Authorization', `Bearer ${token}`);
