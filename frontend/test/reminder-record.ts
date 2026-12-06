import type { Reminder } from '@/app/contexts/RemindersContext';

/**
 * A reminder as the API's `ReminderResponseDto` answers it (SPEC-007): the 2º Leilão of a property
 * on 09/03/2027 10:00 in Brasília, 1 day before, still scheduled. Override what a test is about.
 * The legacy `channel`, `scheduledAt` and `status` it still sends (AR-28) are not part of the type.
 */
export function reminderRecord(overrides: Partial<Reminder> = {}): Reminder {
  return {
    _id: '64b7f0000000000000000001',
    auctionCode: '8555512345678',
    roundLabel: '2º Leilão',
    dateAt: '2027-03-09T13:00:00.000Z',
    leadMinutes: 1440,
    sendAt: '2027-03-08T13:00:00.000Z',
    state: 'SCHEDULED',
    cancelReason: null,
    sentAt: null,
    description: null,
    createdAt: '2026-12-02T10:00:00.000Z',
    auction: {
      _id: '64b7f0000000000000000a01',
      code: '8555512345678',
      title: 'Casa em Nova Parnamirim',
      city: 'Parnamirim',
      state: 'RN',
      detailsUrl: null,
    },
    ...overrides,
  };
}
