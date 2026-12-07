// AR-17: stored auctions hold Decimal128 prices, read as Decimals; phases are written as
// Decimal128 only.
import { describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { Decimal } from '../common/money/money.js';
import {
  fromStoredPhase,
  fromStoredRound,
  toAuction,
  toStoredPhase,
  toStoredRound,
} from './auction.mapper.js';
import { PaymentMethod, PhaseModality, type AuctionFile } from './schemas/auction.schema.js';

const d128 = (value: string) => Types.Decimal128.fromString(value);
const UPDATED = new Date('2026-01-15T12:00:00.000Z');
// Reads are made at an instant the spec chooses (AR-24); by default the one of the record.
const read = (doc: Parameters<typeof toAuction>[0], now: Date = UPDATED) => toAuction(doc, now);

describe('toAuction', () => {
  it('reads Decimal128 prices (the new shape) as Decimals', () => {
    const phase = { modality: PhaseModality.ONLINE_SALES, minimumPrice: d128('91589.89') };
    const auction = read({
      code: 'A1',
      appraisalPrice: d128('250000'),
      phases: [phase],
      currentPhase: phase,
      updatedAt: UPDATED,
    });

    expect(auction.appraisalPrice?.toFixed()).toBe('250000');
    expect(auction.phases[0]?.minimumPrice?.toFixed()).toBe('91589.89');
    expect(auction.currentPhase?.minimumPrice?.toFixed()).toBe('91589.89');
  });

  // AR-28 contract: the #34 migration left no number price behind, so one is a fault.
  it('refuses a number price, which only a skipped migration would leave (DV-34)', () => {
    const legacy = { modality: PhaseModality.ONLINE_SALES, minimumPrice: 91589.89 };
    const record = (overrides: object) =>
      read({ code: 'A1', updatedAt: UPDATED, ...overrides } as Parameters<typeof toAuction>[0]);

    expect(() => record({ appraisalPrice: 250000 })).toThrow('Stored money is not Decimal128');
    expect(() => record({ phases: [legacy] })).toThrow(TypeError);
    expect(() => record({ currentPhase: legacy })).toThrow(TypeError);
  });

  it('answers null prices and defaults for a bare record, and the last phase as current', () => {
    const first = { modality: PhaseModality.SFI_AUCTION };
    const last = { modality: PhaseModality.ONLINE_SALES, minimumPrice: null };
    const auction = read({ code: 'A1', phases: [first, last], updatedAt: UPDATED });

    expect(auction).toMatchObject({
      appraisalPrice: null,
      title: null,
      address: null,
      fulfilled: false,
      available: true,
      editalUrl: null,
    });
    expect(auction.phases.map((phase) => phase.minimumPrice)).toEqual([null, null]);
    expect(auction.currentPhase?.modality).toBe(PhaseModality.ONLINE_SALES);
    expect(read({ code: 'A2', updatedAt: UPDATED }).currentPhase).toBeNull();
  });

  it('prefers the R2 copy of a file and falls back to Caixa', () => {
    const auction = read({
      code: 'A1',
      image: { originalUrl: 'https://caixa.example.test/f.jpg', mimeType: 'image/jpeg' },
      matricula: {
        originalUrl: 'https://caixa.example.test/m.pdf',
        publicUrl: 'https://files.example.test/m.pdf',
        mimeType: 'application/pdf',
      },
      updatedAt: UPDATED,
    });

    expect(auction.imageUrl).toBe('https://caixa.example.test/f.jpg');
    expect(auction).not.toHaveProperty('matriculaUrl');
  });

  // SPEC-004 BR-004-22, BR-004-30, SC-18: the copies a collection keeps.
  describe('the copies of a collected property', () => {
    const photo = (key: string) => ({
      originalUrl: `https://venda-imoveis.caixa.gov.br/fotos/${key}.jpg`,
      storageKey: `auctions/A1/photos/${key}.jpg`,
      publicUrl: `https://files.example.test/auctions/A1/photos/${key}.jpg`,
      mimeType: 'image/jpeg',
    });

    it('lists the gallery copies in order and serves the current edital copy', () => {
      const auction = read({
        code: 'A1',
        photos: [photo('a'), photo('b')],
        edital: {
          originalUrl: 'https://venda-imoveis.caixa.gov.br/editais/E1.PDF',
          storageKey: 'auctions/A1/edital/x.pdf',
          publicUrl: 'https://files.example.test/auctions/A1/edital/x.pdf',
          mimeType: 'application/pdf',
        },
        updatedAt: UPDATED,
      });

      expect(auction.photoUrls).toEqual([
        'https://files.example.test/auctions/A1/photos/a.jpg',
        'https://files.example.test/auctions/A1/photos/b.jpg',
      ]);
      expect(auction.editalUrl).toBe('https://files.example.test/auctions/A1/edital/x.pdf');
    });

    it('has no gallery and no edital for a property never collected', () => {
      expect(read({ code: 'A1', updatedAt: UPDATED })).toMatchObject({
        photoUrls: [],
        editalUrl: null,
        documents: { matricula: { available: false, withheld: false } },
      });
    });

    it('never hands out a URL for a private matrícula copy, only that it exists (SC-18)', () => {
      const auction = read({
        code: 'A1',
        matricula: {
          originalUrl: 'https://venda-imoveis.caixa.gov.br/editais/matricula/XX/A1.pdf',
          storageKey: 'private/auctions/A1/matricula/x.pdf',
          mimeType: 'application/pdf',
        },
        updatedAt: UPDATED,
      });

      expect(auction.documents.matricula).toMatchObject({ available: true, withheld: false });
      expect(JSON.stringify(auction)).not.toContain('caixa.gov.br/editais/matricula');
      expect(JSON.stringify(auction)).not.toContain('private/');
    });

    // SPEC-005 BR-005-28, BR-005-21, SC-18: a legacy copy is not linked by the API, and is not "not published".
    it.each([
      [
        'a legacy public-bucket copy',
        {
          originalUrl: 'https://caixa-origin.test/m.pdf',
          storageKey: 'documents/A1/m.pdf',
          publicUrl: 'https://files.legacy.test/m.pdf',
        },
      ],
      ['only Caixa’s own link', { originalUrl: 'https://caixa-origin.test/m.pdf' }],
    ])('withholds %s: no URL anywhere, not available', (_, file) => {
      const auction = read({
        code: 'A1',
        matricula: { ...file, mimeType: 'application/pdf' },
        updatedAt: UPDATED,
      });

      expect(auction.documents.matricula).toMatchObject({ available: false, withheld: true });
      expect(auction).not.toHaveProperty('matriculaUrl');
      const text = JSON.stringify(auction);
      expect(text).not.toContain('files.legacy.test');
      expect(text).not.toContain('caixa-origin.test');
    });

    it('is neither available nor withheld for a property with no matrícula stored', () => {
      expect(read({ code: 'A1', updatedAt: UPDATED }).documents.matricula).toMatchObject({
        available: false,
        withheld: false,
      });
    });

    // BR-005-21, SC-18: `withheld` needs a real copy or link; an empty or blank record is none.
    it.each([
      ['an empty matricula object', {}],
      ['blank fields', { storageKey: '', publicUrl: '  ', originalUrl: '' }],
      ['only a mime type', { mimeType: 'application/pdf' }],
    ])('is neither available nor withheld for %s', (_, matricula) => {
      const auction = read({
        code: 'A1',
        matricula: matricula as AuctionFile,
        updatedAt: UPDATED,
      });

      expect(auction.documents.matricula).toMatchObject({ available: false, withheld: false });
    });

    it('skips a photo copy that has no public URL', () => {
      const auction = read({
        code: 'A1',
        photos: [
          { originalUrl: 'https://venda-imoveis.caixa.gov.br/fotos/z.jpg', mimeType: 'image/jpeg' },
        ],
        updatedAt: UPDATED,
      });

      expect(auction.photoUrls).toEqual([]);
    });
  });
});

// BR-005-22: a detail list (payment methods, expense rules) is unknown (null), collected and none
// ([]), or its values. The top level wins; a legacy document may hold only the phase mirror.
describe('toAuction detail lists (BR-005-22)', () => {
  const COLLECTED = new Date('2026-01-10T12:00:00.000Z');
  const phaseOf = (mirror: Record<string, unknown>) => ({
    modality: PhaseModality.SFI_AUCTION,
    minimumPrice: d128('100000'),
    ...mirror,
  });
  const methods = (doc: Record<string, unknown>) =>
    read({ code: 'A1', updatedAt: UPDATED, ...doc } as Parameters<typeof toAuction>[0])
      .paymentMethods;

  it.each([
    [
      'no top level, a value in the mirror, not collected (a legacy document)',
      { currentPhase: phaseOf({ paymentMethods: ['FGTS'] }) },
      ['FGTS'],
    ],
    [
      'a null top level, a value in the mirror',
      { paymentMethods: null, currentPhase: phaseOf({ paymentMethods: ['FGTS'] }) },
      ['FGTS'],
    ],
    [
      'an empty top level, a value in the mirror',
      { paymentMethods: [], currentPhase: phaseOf({ paymentMethods: ['FGTS'] }) },
      ['FGTS'],
    ],
    [
      'the top level over the mirror',
      { paymentMethods: ['FINANCING'], currentPhase: phaseOf({ paymentMethods: ['FGTS'] }) },
      ['FINANCING'],
    ],
    ['nothing anywhere, not collected: unknown', {}, null],
    [
      'an empty mirror and a null top level, not collected: unknown',
      { paymentMethods: null, currentPhase: phaseOf({ paymentMethods: [] }) },
      null,
    ],
    ['an empty top level, not collected: unknown', { paymentMethods: [] }, null],
    ['nothing anywhere, collected: Caixa published none', { detailsCollectedAt: COLLECTED }, []],
    [
      'a null top level and an empty mirror, collected: none',
      {
        detailsCollectedAt: COLLECTED,
        paymentMethods: null,
        currentPhase: phaseOf({ paymentMethods: [] }),
      },
      [],
    ],
    [
      'an empty top level, collected: none',
      { detailsCollectedAt: COLLECTED, paymentMethods: [] },
      [],
    ],
    [
      'a value, collected',
      { detailsCollectedAt: COLLECTED, paymentMethods: ['OWN_RESOURCES'] },
      ['OWN_RESOURCES'],
    ],
  ])('%s', (_name, doc, expected) => {
    expect(methods(doc)).toEqual(expected);
  });

  it('reads the expense rules the same way', () => {
    const rule = { type: 'Condomínio', description: 'Comprador.' };
    const rules = (doc: Record<string, unknown>) =>
      read({ code: 'A1', updatedAt: UPDATED, ...doc } as Parameters<typeof toAuction>[0])
        .expenseRules;

    expect(rules({ currentPhase: phaseOf({ expenseRules: [rule] }) })).toEqual([rule]);
    expect(rules({})).toBeNull();
    expect(rules({ detailsCollectedAt: COLLECTED })).toEqual([]);
    expect(rules({ detailsCollectedAt: COLLECTED, expenseRules: [rule] })).toEqual([rule]);
  });

  it('does not share the stored array with the auction', () => {
    const stored = ['FGTS'];
    const auction = read({ code: 'A1', paymentMethods: stored, updatedAt: UPDATED } as never);

    auction.paymentMethods?.push(PaymentMethod.FINANCING);

    expect(stored).toEqual(['FGTS']);
  });
});

// BR-004-30: the document the public page shows is the LATEST stored version of its kind.
describe('toAuction document versions', () => {
  const version = (kind: 'EDITAL' | 'MATRICULA', retrievedAt: string) => ({
    kind,
    contentHash: `hash-${retrievedAt}`,
    retrievedAt: new Date(retrievedAt),
    checkedAt: new Date(retrievedAt),
    publishedAt: null,
    storageKey: `k-${retrievedAt}`,
    originalUrl: 'https://venda-imoveis.caixa.gov.br/x.pdf',
    mimeType: 'application/pdf',
  });

  it('takes the retrieval date of the latest version of each kind (versions are oldest first)', () => {
    const auction = read({
      code: 'A1',
      documentVersions: [
        version('EDITAL', '2026-01-02T00:00:00.000Z'),
        version('MATRICULA', '2026-01-03T00:00:00.000Z'),
        version('EDITAL', '2026-01-09T00:00:00.000Z'),
      ],
      updatedAt: UPDATED,
    } as never);

    expect(auction.documents.edital.retrievedAt).toEqual(new Date('2026-01-09T00:00:00.000Z'));
    expect(auction.documents.matricula.retrievedAt).toEqual(new Date('2026-01-03T00:00:00.000Z'));
  });

  it('has no retrieval date without versions, or without a version of that kind', () => {
    expect(read({ code: 'A1', updatedAt: UPDATED }).documents.edital.retrievedAt).toBeNull();
    const onlyEdital = read({
      code: 'A1',
      documentVersions: [version('EDITAL', '2026-01-02T00:00:00.000Z')],
      updatedAt: UPDATED,
    } as never);
    expect(onlyEdital.documents.matricula.retrievedAt).toBeNull();
  });
});

// SPEC-004 BR-004-13, BR-004-14, BR-004-16, BR-004-17: what a read computes against "now".
describe('toAuction read-time state', () => {
  const MARCH_10_10H = new Date('2026-03-10T13:00:00.000Z'); // 10h00 in Brasília
  const rounds = [
    { label: '1º Leilão', minimumPrice: d128('150000'), date: MARCH_10_10H },
    {
      label: '2º Leilão',
      minimumPrice: d128('120000'),
      date: new Date('2026-03-16T13:00:00.000Z'),
    },
  ];
  const phase = { modality: PhaseModality.SFI_AUCTION, minimumPrice: d128('150000') };
  const stored = {
    code: 'A1',
    appraisalPrice: d128('200000'),
    phases: [phase],
    currentPhase: phase,
    rounds,
    updatedAt: UPDATED,
  };
  const at = (iso: string) => read(stored, new Date(iso));

  it('shows the 1st round price and discount until 09h59, the 2nd from 10h00, with no import', () => {
    expect(at('2026-03-10T12:59:59.999Z')).toMatchObject({ active: true });
    expect(at('2026-03-10T12:59:59.999Z').currentMinimumPrice?.toFixed()).toBe('150000');
    expect(at('2026-03-10T12:59:59.999Z').discountPercent?.toFixed()).toBe('25');
    expect(at('2026-03-10T13:00:00.000Z').currentMinimumPrice?.toFixed()).toBe('120000');
    expect(at('2026-03-10T13:00:00.000Z').discountPercent?.toFixed()).toBe('40');
  });

  it('is inactive once every round has passed, and keeps its last known data (BR-004-17)', () => {
    const closed = at('2026-03-16T13:00:00.000Z');

    expect(closed.active).toBe(false);
    expect(closed.available).toBe(true);
    // No round is left: the list price stands as the last known one.
    expect(closed.currentMinimumPrice?.toFixed()).toBe('150000');
    expect(closed.code).toBe('A1');
  });

  it('is inactive when the last list did not have it, whatever its dates', () => {
    const gone = read({ ...stored, available: false }, new Date('2026-03-01T00:00:00Z'));

    expect(gone).toMatchObject({ available: false, active: false });
  });

  it('keeps a negative discount, never clamped (BR-004-14)', () => {
    const dear = read({ ...stored, rounds: undefined, appraisalPrice: d128('100000') });

    expect(dear.discountPercent?.toFixed()).toBe('-50');
  });

  it('knows nothing it was not told: no rounds is active with the list price; no price is null', () => {
    const fresh = read({ code: 'A1', updatedAt: UPDATED });

    expect(fresh).toMatchObject({
      active: true,
      currentMinimumPrice: null,
      discountPercent: null,
      rounds: [],
      occupancy: null,
    });
  });
});

describe('toStoredPhase', () => {
  it('AR-17: writes the price as Decimal128 and leaves absent fields absent', () => {
    expect(
      toStoredPhase({ modality: PhaseModality.ONLINE_SALES, minimumPrice: new Decimal('10.5') }),
    ).toEqual({ modality: PhaseModality.ONLINE_SALES, minimumPrice: d128('10.5') });
    expect(toStoredPhase({ modality: PhaseModality.ONLINE_SALES, minimumPrice: null })).toEqual({
      modality: PhaseModality.ONLINE_SALES,
      minimumPrice: null,
    });
  });

  it('round-trips a phase with every field through fromStoredPhase', () => {
    const phase = {
      modality: PhaseModality.SFI_AUCTION,
      minimumPrice: new Decimal('120000.5'),
      phaseDates: [new Date('2026-03-03T13:00:00.000Z')],
      paymentMethods: [PaymentMethod.FGTS],
      expenseRules: [{ type: 'Condomínio', description: 'Comprador' }],
    };

    const stored = toStoredPhase(phase);
    expect(stored).toEqual({ ...phase, minimumPrice: d128('120000.5') });
    expect(fromStoredPhase(stored)).toEqual(phase);
  });
});

describe('a stored round (AR-17)', () => {
  const date = new Date('2026-03-10T13:00:00Z');
  const base = { label: 'Licitação', date, minimumPrice: new Decimal('100.00') };

  it('keeps the list’s later price as Decimal128, and no field when there is none', () => {
    const stored = toStoredRound({ ...base, listPrice: new Decimal('90.5') });

    expect(stored.listPrice?.toString()).toBe('90.5');
    expect(fromStoredRound(stored).listPrice).toEqual(new Decimal('90.5'));
    expect(toStoredRound(base)).not.toHaveProperty('listPrice');
    expect(fromStoredRound(toStoredRound(base))).not.toHaveProperty('listPrice');
  });
});
