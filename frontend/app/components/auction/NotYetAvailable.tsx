import ScheduleOutlined from '@mui/icons-material/ScheduleOutlined';
import Typography from '@mui/material/Typography';
import { useTranslations } from 'next-intl';

/**
 * DS-17 (SPEC-005 frame): a field Caixa's details page has not given us yet (`null`, BR-005-22).
 * Not "Não informado": that says Caixa published nothing (`CaixaText`, an empty list).
 */
export default function NotYetAvailable() {
  const t = useTranslations('auctionParts');
  return (
    <Typography
      variant="body2"
      sx={{ display: 'flex', alignItems: 'center', gap: 1, color: 'text.secondary', m: 0 }}
    >
      <ScheduleOutlined aria-hidden fontSize="small" />
      <span>{t('notYetAvailable')}</span>
    </Typography>
  );
}
