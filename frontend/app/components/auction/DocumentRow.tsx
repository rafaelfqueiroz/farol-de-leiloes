import OpenInNew from '@mui/icons-material/OpenInNew';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import { visuallyHidden } from '@mui/utils';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { safeHttpUrl } from '@/lib/auction-view';
import DateText from '../patterns/DateText';

export interface DocumentRowProps {
  /** "Edital", "Matrícula". */
  name: string;
  /** When Caixa's copy was taken; shown as a date, in Brasília time. */
  retrievedAt?: string | null;
  /** A line under the name: "Para abrir a matrícula, entre na sua conta." */
  hint?: ReactNode;
  /** Says Caixa published none (BR-005-21): replaces the date, the hint and every action. */
  missing?: ReactNode;
  /** A public link (the edital): opens in a new tab and says so to screen readers. */
  href?: string | null;
  /** The action when it is not a public link (the matrícula button); wins over `href`. */
  action?: ReactNode;
}

/**
 * DS-17 (SPEC-005 frame): one document of a property: its name, when we copied it and one action
 * at the end of the line, wrapping under the text on a phone. The matrícula is not a link here:
 * its address is issued per request to a signed-in account (SC-25), so the page hands in a button.
 */
export default function DocumentRow({
  name,
  retrievedAt,
  hint,
  missing,
  href,
  action,
}: DocumentRowProps) {
  const t = useTranslations('auctionParts');
  const link = safeHttpUrl(href);
  return (
    <Box
      sx={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 1,
        columnGap: 2,
        py: 1.5,
        borderBottom: 1,
        borderColor: 'divider',
        '&:last-child': { borderBottom: 0 },
      }}
    >
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25, minWidth: 0 }}>
        <Typography variant="body2" component="strong" sx={{ fontWeight: 600 }}>
          {name}
        </Typography>
        {missing ? (
          <Typography variant="body2" color="text.secondary">
            {missing}
          </Typography>
        ) : null}
        {!missing && retrievedAt ? (
          <Typography variant="caption" color="text.secondary">
            {t.rich('document.retrievedOn', { date: () => <DateText value={retrievedAt} /> })}
          </Typography>
        ) : null}
        {!missing && hint ? (
          <Typography variant="caption" color="text.secondary">
            {hint}
          </Typography>
        ) : null}
      </Box>
      {missing
        ? null
        : (action ??
          (link ? (
            <Button
              variant="outlined"
              component="a"
              href={link}
              target="_blank"
              rel="noopener noreferrer"
              endIcon={<OpenInNew aria-hidden />}
              sx={{ flexShrink: 0 }}
            >
              {t('document.open', { name: name.toLowerCase() })}{' '}
              <Box component="span" sx={visuallyHidden}>
                {t('opensInNewTab')}
              </Box>
            </Button>
          ) : null))}
    </Box>
  );
}
