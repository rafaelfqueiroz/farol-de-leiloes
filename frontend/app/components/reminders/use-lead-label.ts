import { useTranslations } from 'next-intl';
import { leadParts } from '@/lib/reminder-schedule';

/**
 * SPEC-007 BR-007-15: a lead time in words, from the catalogue. `label` is the figure ("1 dia",
 * "90 minutos", "Na hora da data"); `before` reads in a sentence ("1 dia antes", "na hora da data").
 */
export function useLeadLabel() {
  const t = useTranslations('reminders.lead');
  const label = (minutes: number): string => {
    if (minutes === 0) return t('atDate');
    const { amount, unit } = leadParts(minutes);
    return t(unit, { count: amount });
  };
  const before = (minutes: number): string =>
    minutes === 0 ? t('beforeAtDate') : t('before', { lead: label(minutes) });
  return { label, before };
}
