// SPEC-007 BR-007-14, BR-007-15, DL-007-06: when a reminder is sent. The send time is the date of a
// property round minus the lead time. Brazil has no daylight saving time (Brasília is UTC-3 all
// year), so a day is 1440 minutes and the whole computation is on instants (AR-23); the API
// recomputes it and is the authority. Pure: "now" is an argument (AR-24).
import { toUtcInstant, tryParseInstant } from './dates';

export type LeadUnit = 'minutes' | 'hours' | 'days';

export const MINUTES_PER_UNIT: Record<LeadUnit, number> = { minutes: 1, hours: 60, days: 1440 };

/** BR-007-15: the longest lead time, 366 days (a leap year), in minutes; the API's limit. */
export const MAX_LEAD_MINUTES = 366 * MINUTES_PER_UNIT.days;

/** DL-007-06: the shortcuts that fill the number and the unit; the week is 7 days. */
export const LEAD_SHORTCUTS = [
  { key: 'hour', amount: 1, unit: 'hours' },
  { key: 'day', amount: 1, unit: 'days' },
  { key: 'threeDays', amount: 3, unit: 'days' },
  { key: 'week', amount: 7, unit: 'days' },
] as const satisfies readonly { key: string; amount: number; unit: LeadUnit }[];

/**
 * The lead time in minutes for what the person typed: a whole number from zero (the date itself)
 * to the API's limit, else null. Signs, decimals and exponents are not a lead time.
 */
export function leadMinutesOf(amount: string, unit: LeadUnit): number | null {
  // leading zeros are no part of the value ("0000000001" is 1); what is left must fit a safe integer
  const text = amount.trim().replace(/^0+(?=\d)/, '');
  if (!/^\d{1,9}$/.test(text)) return null;
  const minutes = Number(text) * MINUTES_PER_UNIT[unit];
  return minutes <= MAX_LEAD_MINUTES ? minutes : null;
}

/** The number and unit a stored lead time reads best as: the largest unit that divides it evenly. */
export function leadParts(minutes: number): { amount: number; unit: LeadUnit } {
  if (minutes > 0 && minutes % MINUTES_PER_UNIT.days === 0) {
    return { amount: minutes / MINUTES_PER_UNIT.days, unit: 'days' };
  }
  if (minutes > 0 && minutes % MINUTES_PER_UNIT.hours === 0) {
    return { amount: minutes / MINUTES_PER_UNIT.hours, unit: 'hours' };
  }
  return { amount: minutes, unit: 'minutes' };
}

/** BR-007-14: the date minus the lead time, as an ISO instant (UTC). */
export function sendAtOf(dateAt: string, leadMinutes: number): string {
  const date = tryParseInstant(dateAt);
  if (!date) throw new RangeError(`Expected an instant, got: ${dateAt}`);
  return toUtcInstant(new Date(date.getTime() - leadMinutes * 60_000));
}

/** The API refuses a send time that is not in the future (REMINDER_DATE_IN_PAST): now counts as past. */
export function isSendTimePast(sendAt: string, now: Date): boolean {
  const date = tryParseInstant(sendAt);
  return date === null || date.getTime() <= now.getTime();
}
