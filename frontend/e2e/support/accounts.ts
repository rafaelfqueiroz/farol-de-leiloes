// The seeded test accounts and fixtures of the reference workload (SPEC-003 BR-003-08). These
// repeat backend/scripts/reference-workload/accounts.ts and catalog.ts (FIXTURE_AUCTIONS), which
// the stack's `seed` service writes; change both together. Test values only: they exist in the
// E2E stack's throwaway MongoDB and nowhere else (TS-27).

export interface E2eAccount {
  email: string;
  password: string;
}

export const ACCOUNTS = {
  investor: { email: 'investidor.e2e@farol.test', password: 'Farol-E2E-investidor-2026' },
  // Seeded with `isAdmin: true` (SPEC-002 DL-002-05), the capability the admin screens need. It
  // lives in the database only: these objects are the sign-in body, which takes nothing else.
  admin: { email: 'admin.e2e@farol.test', password: 'Farol-E2E-admin-2026' },
  /** SPEC-008: the reminder e-mails journey's own accounts, one for each viewport. */
  reminderEmailsDesktop: {
    email: 'lembretes-desktop.e2e@farol.test',
    password: 'Farol-E2E-lembretes-2026',
  },
  reminderEmailsPhone: {
    email: 'lembretes-celular.e2e@farol.test',
    password: 'Farol-E2E-lembretes-2026',
  },
  /** SPEC-008: the unsubscribe journey's own accounts, one for each viewport. */
  unsubscribeDesktop: {
    email: 'cancelar-desktop.e2e@farol.test',
    password: 'Farol-E2E-cancelar-2026',
  },
  unsubscribePhone: {
    email: 'cancelar-celular.e2e@farol.test',
    password: 'Farol-E2E-cancelar-2026',
  },
  /** Never confirmed its email: what /verify-email is for. */
  unverified: {
    email: 'nao-verificado.e2e@farol.test',
    password: 'Farol-E2E-nao-verificado-2026',
  },
} as const satisfies Record<string, E2eAccount>;

/** Published as "26/01/2026 - 10h00", Brasília time. */
export const BRASILIA_TEN_AM_AUCTION = '9000000000001';

/**
 * The named SPEC-005 fixtures of backend/scripts/reference-workload/catalog.ts (FIXTURE_AUCTIONS,
 * where each one's data and the acceptance criteria it serves are documented); change both
 * together: test/structural/fixture-auctions.test.ts fails when they differ. Dates are relative to the seed's reference date, i.e. the day the stack was seeded.
 */
export const FIXTURE_AUCTIONS = {
  /** AC-22: the published "26/01/2026 - 10h00" date, now a typical active page (no round collected). */
  BRASILIA_TEN_AM: BRASILIA_TEN_AM_AUCTION,
  /** AC-7, AC-8, AC-10: Natal, Casa, FGTS + financing, unoccupied; photos, edital, matrícula. */
  RN_NATAL_FGTS_FINANCING: '9000000000011',
  /** AC-7, AC-8: Parnamirim, Casa, FGTS only, occupied. */
  RN_PARNAMIRIM_FGTS_ONLY: '9000000000012',
  /** AC-9: Natal, Casa, payment methods unknown (details pending). */
  RN_NATAL_PAYMENTS_UNKNOWN: '9000000000013',
  /** AC-10: Natal, Casa, occupancy unknown. */
  RN_NATAL_OCCUPANCY_UNKNOWN: '9000000000014',
  /** AC-11: Natal, Casa, 39,90% off (R$ 120.200,00 of R$ 200.000,00), beside the 40,00% one. */
  RN_NATAL_DISCOUNT_39_9: '9000000000015',
  /** AC-12: SFI, 1st round passed (R$ 192.622,00), 2nd current (R$ 140.000,00). */
  SFI_SECOND_ROUND_CURRENT: '9000000000021',
  /** AC-12: SFI, 1st round still running (R$ 192.622,00), 2nd (R$ 140.000,00) later. */
  SFI_FIRST_ROUND_RUNNING: '9000000000022',
  /** AC-17, AC-18: details not collected yet. */
  DETAILS_PENDING: '9000000000031',
  /** AC-20: unavailable, last seen 30 days before the reference date. */
  UNAVAILABLE_30_DAYS: '9000000000041',
  /** A round in the past, still available: no longer active (BR-004-16). */
  PAST_ROUND: '9000000000042',
  /** AC-15: the only property of Natal's "Bairro Inativo", unavailable. */
  RN_NATAL_INACTIVE_NEIGHBOURHOOD: '9000000000043',
  /** AC-9, AC-17: collected, with no payment method and no expense rule published ([]). */
  COLLECTED_NO_LISTS: '9000000000051',
} as const;
