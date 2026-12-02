import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { useTranslations } from 'next-intl';
import PlainText from '../patterns/PlainText';

export interface CaixaTextProps {
  /** A short heading above the text: "Condomínio". */
  label?: string;
  /** What Caixa published; `null`, empty or blank = it published nothing. */
  text: string | null;
  /** "Texto publicado pela Caixa." under the text; a page that states it once turns it off. */
  caption?: boolean;
}

/**
 * DS-17 (SPEC-005 frame): text Caixa wrote, shown as it was published and nothing else (a React
 * text node through `PlainText`: never HTML, SC-17, SC-24), with "Texto publicado pela Caixa.". Without
 * text it says "Não informado" and "A Caixa não publicou esta informação." (BR-005-20/21): the
 * three-state rule's "published none", not "not collected yet" (`NotYetAvailable`).
 */
export default function CaixaText({ label, text, caption = true }: CaixaTextProps) {
  const t = useTranslations('auctionParts');
  const published = text !== null && text.trim() !== '';
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5, minWidth: 0 }}>
      {label ? (
        <Typography variant="subtitle2" component="p" sx={{ m: 0 }}>
          {label}
        </Typography>
      ) : null}
      {published ? (
        <>
          <PlainText text={text} />
          {caption ? (
            <Typography variant="caption" color="text.secondary">
              {t('caixaText.caption')}
            </Typography>
          ) : null}
        </>
      ) : (
        <>
          <Typography variant="body2" sx={{ color: 'text.secondary', m: 0 }}>
            {t('notPublished.title')}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {t('notPublished.hint')}
          </Typography>
        </>
      )}
    </Box>
  );
}
