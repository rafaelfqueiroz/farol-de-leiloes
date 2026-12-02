import type { AuctionRecord } from '@/lib/auction';

/** A complete v2 property as the API answers (SPEC-005): override the fields a test is about. */
export function auctionRecord(overrides: Partial<AuctionRecord> = {}): AuctionRecord {
  return {
    code: '1444400000001',
    title: 'Título da Caixa',
    address: { neighborhood: 'Ponta Negra', city: 'Natal', state: 'RN' },
    appraisalPrice: '250000.00',
    phases: [{ modality: 'SFI_AUCTION', minimumPrice: '187500.00' }],
    currentPhase: { modality: 'SFI_AUCTION', minimumPrice: '187500.00' },
    propertyType: 'Casa',
    detailsUrl: null,
    imageUrl: null,
    photoUrls: [],
    matriculaUrl: null,
    hasMatricula: false,
    editalUrl: null,
    description: null,
    fulfilled: false,
    available: true,
    active: true,
    currentMinimumPrice: '187500.00',
    discountPercent: '25.00',
    rounds: null,
    currentRound: { label: '1º Leilão', date: '2026-12-09T13:00:00.000Z' },
    occupancy: 'UNOCCUPIED',
    paymentMethods: null,
    expenseRules: null,
    detailsCollectedAt: null,
    lastSeenAt: null,
    documents: {
      edital: { available: false, url: null, retrievedAt: null },
      matricula: { available: false, retrievedAt: null },
    },
    updatedAt: '2026-12-01T12:00:00.000Z',
    ...overrides,
  };
}
