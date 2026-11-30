// SPEC-004 BR-004-20, SC-24: the REAL HttpCaixaAccess under the detail pass, against an in-process
// server on the loopback interface (TS-01, TS-07: nothing reaches Caixa). The repository and the
// storage are fakes and the pauses are fake time (TS-06); only the HTTP is real.
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../test/fakes/fake-clock.js';
import { FakeCopyStorage } from '../../../test/fakes/fake-copy-storage.js';
import {
  aCandidate,
  aStoredProperty,
  FakeEnrichmentRepository,
} from '../../../test/fakes/fake-enrichment-repository.js';
import { FakeSleeper } from '../../../test/fakes/fake-sleeper.js';
import { testBusinessConfig, testEnv } from '../../../test/support/test-env.js';
import { schedulerConfigFrom } from '../../config/scheduler.config.js';
import type { StorageService } from '../../storage/storage.service.js';
import { HttpCaixaAccess } from '../caixa/http-caixa-access.js';
import type { PropertyChangeService } from '../changes/property-change.service.js';
import { DetailApplier } from './detail-applier.js';
import { DetailEnrichmentPass } from './detail-enrichment-pass.js';
import type { EnrichmentRepository } from './enrichment.repository.js';
import { FileCopier } from './file-copier.js';
import { PropertyCopier } from './property-copier.js';

describe('DetailEnrichmentPass over HttpCaixaAccess', () => {
  let server: Server;
  let origin: string;
  let respond: (response: ServerResponse) => void;
  let asked: string[];
  let caixa: HttpCaixaAccess;

  beforeEach(async () => {
    asked = [];
    server = createServer((request, response) => {
      asked.push(request.url ?? '');
      respond(response);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    // Long enough that the headers always arrive before it, so only the body stalls.
    caixa = new HttpCaixaAccess({ requestTimeoutMs: 2000, maxDownloadBytes: 1024 * 1024 }, origin);
  });

  afterEach(async () => {
    await caixa.onModuleDestroy();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  it(
    'stops at a 503 whose body stalls: blocked, and no further request',
    { timeout: 30_000 },
    async () => {
      respond = (response) => {
        response.writeHead(503, { 'Content-Type': 'text/html' });
        response.write('<html>'); // and never ends
      };
      const clock = new FakeClock(new Date('2026-11-24T12:00:00.000Z'));
      const sleeper = new FakeSleeper(clock);
      const repository = new FakeEnrichmentRepository();
      for (const code of ['0001', '0002']) {
        repository.candidates.push(aCandidate(code));
        repository.stored.set(
          code,
          aStoredProperty(code, { detailsUrl: `${origin}/p?id=${code}` }),
        );
      }
      const business = testBusinessConfig();
      const copier = new FileCopier(new FakeCopyStorage() as unknown as StorageService, business);
      const pass = new DetailEnrichmentPass(
        caixa,
        repository as unknown as EnrichmentRepository,
        new PropertyCopier(copier, business),
        new DetailApplier(
          { recordUnlessRepeated: async () => undefined } as unknown as PropertyChangeService,
          repository as unknown as EnrichmentRepository,
        ),
        clock,
        sleeper,
        schedulerConfigFrom(testEnv()),
        business,
      );

      const result = await sleeper.drive(
        pass.run({
          importRunId: '0123456789abcdef01234567',
          brasiliaDate: '2026-11-24',
          previous: { collected: 0, failed: 0, blocked: false, pages: 0, requests: 0 },
          assertHeld: () => Promise.resolve(),
          saveProgress: () => Promise.resolve(),
        }),
        25_000,
      );

      expect(result).toEqual({ collected: 0, failed: 0, blocked: true, pages: 1, requests: 1 });
      expect(asked).toEqual(['/p?id=0001']);
      expect(repository.failures).toEqual([]);
    },
  );
});
