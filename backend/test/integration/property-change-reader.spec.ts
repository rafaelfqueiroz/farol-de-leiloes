// SPEC-008 BR-008-18, BR-008-24 / SPEC-004 BR-004-25: the job's read of the change entries of a set of
// properties over a window, (after, upTo], over a real MongoDB (Testcontainers).
import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { Test, type TestingModule } from '@nestjs/testing';
import { type Model, Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PropertyChangeRepository } from '../../src/auctions/changes/property-change.repository.js';
import {
  PropertyChangeEntity,
  PropertyChangeSchema,
} from '../../src/auctions/changes/property-change.schema.js';
import {
  CHANGE_READ_CHUNK,
  PropertyChangeService,
} from '../../src/auctions/changes/property-change.service.js';
import { applyMongooseDefaults } from '../../src/common/mongo/query-safety.js';
import { useTestDatabase } from '../support/test-database.js';

const AFTER = new Date('2026-03-10T12:00:00.000Z');
const UP_TO = new Date('2026-03-11T12:00:00.000Z');
const INSIDE = new Date('2026-03-11T00:00:00.000Z');

const row = (propertyCode: string, createdAt: Date, extra: Record<string, unknown> = {}) => ({
  propertyCode,
  importRunId: new Types.ObjectId(),
  source: 'LIST',
  type: 'PRICE_DROPPED',
  relevant: true,
  field: 'currentMinimumPrice',
  oldValue: '100.00',
  newValue: '90.00',
  createdAt,
  ...extra,
});

describe('PropertyChangeService.findForCodesByJob (integration)', () => {
  const db = useTestDatabase();
  let moduleRef: TestingModule;
  let service: PropertyChangeService;

  beforeAll(async () => {
    applyMongooseDefaults(); // as in production (SC-10): the operators must survive sanitizeFilter
    moduleRef = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(db.uri),
        MongooseModule.forFeature([
          { name: PropertyChangeEntity.name, schema: PropertyChangeSchema },
        ]),
      ],
      providers: [PropertyChangeService, PropertyChangeRepository],
    }).compile();
    service = moduleRef.get(PropertyChangeService);
    const changes = moduleRef.get<Model<unknown>>(getModelToken(PropertyChangeEntity.name));
    await changes.collection.insertMany([
      row('A', AFTER, { newValue: 'at-after' }),
      row('A', new Date(AFTER.getTime() + 1), { newValue: 'first' }),
      row('A', UP_TO, { newValue: 'at-up-to', type: 'PRICE_RAISED', relevant: false }),
      row('A', new Date(UP_TO.getTime() + 1), { newValue: 'too-late' }),
      row('B', INSIDE, { newValue: 'of-b' }),
      row('C', INSIDE, { newValue: 'of-c' }),
    ]);
    // More codes than one query takes: one entry each, the last code's the oldest.
    await changes.collection.insertMany(
      Array.from({ length: 2 * CHANGE_READ_CHUNK + 1 }, (_, index) =>
        row(`M${index}`, new Date(INSIDE.getTime() - index)),
      ),
    );
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  const read = async (codes: string[], after = AFTER, upTo = UP_TO) =>
    (await service.findForCodesByJob(codes, after, upTo)).map(
      (entry) => `${entry.propertyCode} ${String(entry.newValue)}`,
    );

  it('BR-008-24: after is excluded and upTo included, oldest first, history-only types too', async () => {
    expect(await read(['A'])).toEqual(['A first', 'A at-up-to']);
  });

  it('BR-008-18: only the codes asked for, each entry once however often its code is listed', async () => {
    expect(await read(['B', 'A', 'B'])).toEqual(['A first', 'B of-b', 'A at-up-to']);
  });

  it('BR-008-24: no code, or an empty window, reads nothing', async () => {
    expect(await read([])).toEqual([]);
    expect(await read(['A'], UP_TO, AFTER)).toEqual([]);
    expect(await read(['A'], UP_TO, UP_TO)).toEqual([]);
  });

  it('AR-35: reads in chunks and answers all of them, oldest first across the chunks', async () => {
    const codes = Array.from({ length: 2 * CHANGE_READ_CHUNK + 1 }, (_, index) => `M${index}`);

    const found = await service.findForCodesByJob(codes, AFTER, UP_TO);

    expect(found.map((entry) => entry.propertyCode)).toEqual([...codes].reverse());
  });
});
