import OpenInNew from '@mui/icons-material/OpenInNew';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import Link from '@mui/material/Link';
import Typography from '@mui/material/Typography';
import { visuallyHidden } from '@mui/utils';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { AuctionRecord } from '@/lib/auction';
import {
  detailsPending,
  forSale,
  formatDiscount,
  hasDiscount,
  caixaListingUrl,
} from '@/lib/auction-view';
import { useAuctionLabels } from './labels';
import DateText from '../patterns/DateText';
import InlineAlert from '../patterns/InlineAlert';
import KeyFactsGrid, { type KeyFact } from '../patterns/KeyFactsGrid';
import Money from '../patterns/Money';
import StatusBadge from '../patterns/StatusBadge';
import NotYetAvailable from './NotYetAvailable';

export interface AuctionPricePanelProps {
  auction: AuctionRecord;
  /**
   * When the data was last collected (ISO instant): the property's `updatedAt`, or the last time a
   * daily list held it once it is no longer for sale. The page decides; the panel only states it.
   */
  updatedAt: string;
}

type PriceLabel = 'current' | 'list' | 'last';

/** BR-005-23: a property off sale shows its last minimum bid; BR-005-22: before details, Caixa's list price. */
function priceLabel(auction: AuctionRecord): PriceLabel {
  if (!forSale(auction)) return 'last';
  return detailsPending(auction) ? 'list' : 'current';
}

/**
 * DS-17 (SPEC-005 frame, "Painel de preço"): the price card of the property page. The amount of the
 * round running now (the server's `currentMinimumPrice`, BR-005-19), its discount, the appraisal,
 * the modalidade and the round's date; the RNF-27 notice that bids and payments happen only on
 * Caixa's channels, with the link to the property there; and when the data is from. Money is the
 * API's string (AR-17); every instant is Brasília time through `DateText` (AR-24). Off sale, the
 * card is muted and the badge is neutral. Nothing here holds state and nothing needs the browser: it renders on the server.
 */
export default function AuctionPricePanel({ auction, updatedAt }: AuctionPricePanelProps) {
  const t = useTranslations('auctionParts');
  const labels = useAuctionLabels();
  const label = priceLabel(auction);
  const offSale = label === 'last';
  const pending = detailsPending(auction);
  const discount = hasDiscount(auction) ? formatDiscount(auction) : null;
  const phase = auction.currentPhase ?? auction.phases[auction.phases.length - 1];
  const round = auction.currentRound ?? (offSale ? lastRound(auction) : null);
  const caixaUrl = caixaListingUrl(auction.detailsUrl);

  let roundValue: ReactNode = <NotYetAvailable />;
  if (!pending && round !== null) {
    const date = round.date;
    roundValue =
      date === null
        ? t('price.roundOpenEnded', { label: round.label })
        : t.rich('price.round', {
            label: round.label,
            date: () => <DateText value={date} withTime />,
          });
  }

  const facts: KeyFact[] = [
    {
      id: 'appraisal',
      label: t('price.appraisal'),
      value: <Money value={auction.appraisalPrice} />,
    },
    {
      id: 'round',
      label: t(offSale ? 'price.lastRound' : 'price.currentRound'),
      value: roundValue,
    },
    {
      id: 'modality',
      label: t('price.modality'),
      value: phase === undefined ? <NotYetAvailable /> : labels.modality(phase.modality),
    },
  ];

  return (
    <Card
      component="aside"
      aria-label={t('price.label')}
      sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, p: 2, minWidth: 0 }}
    >
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25, alignItems: 'flex-start' }}>
        <Typography variant="caption" color="text.secondary">
          {t(`price.${label}`)}
        </Typography>
        <Typography
          variant="metric"
          component="p"
          sx={{ m: 0, color: offSale ? 'text.secondary' : 'text.primary' }}
        >
          <Money value={auction.currentMinimumPrice} />
        </Typography>
        {discount !== null ? (
          <Box sx={{ mt: 0.75 }}>
            <StatusBadge
              status={offSale ? 'cancelled' : 'onTime'}
              label={t('price.discount', { percent: discount })}
            />
          </Box>
        ) : null}
      </Box>

      <KeyFactsGrid facts={facts} variant="ruled" columns={1} />

      <InlineAlert
        severity="info"
        action={
          caixaUrl ? (
            <Link
              href={caixaUrl}
              target="_blank"
              rel="noopener noreferrer"
              sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, minHeight: 44 }}
            >
              {t('price.caixaLink')}
              <OpenInNew aria-hidden fontSize="inherit" />{' '}
              <Box component="span" sx={visuallyHidden}>
                {t('opensInNewTab')}
              </Box>
            </Link>
          ) : undefined
        }
      >
        {t('price.official')}
      </InlineAlert>

      <Typography
        variant="caption"
        color="text.secondary"
        sx={{ fontVariantNumeric: 'tabular-nums' }}
      >
        {t.rich(offSale ? 'price.lastCollected' : 'price.updatedAt', {
          date: () => <DateText value={updatedAt} withTime />,
        })}
      </Typography>
    </Card>
  );
}

/** The last round of an off-sale property that no longer has a current one (null = none known). */
function lastRound(auction: AuctionRecord) {
  const rounds = auction.rounds;
  return rounds?.at(-1) ?? null;
}
