import OpenInNew from '@mui/icons-material/OpenInNew';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import Link from '@mui/material/Link';
import Typography from '@mui/material/Typography';
import { visuallyHidden } from '@mui/utils';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { AuctionRecord, AuctionRound } from '@/lib/auction';
import {
  detailsPending,
  forSale,
  formatDiscount,
  hasDiscount,
  caixaListingUrl,
  modalityOf,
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
   * Off sale only (BR-005-23): the last time a daily list held the property, else when its record
   * last changed (ISO instant). A different fact from `lastUpdate`; the two are never merged.
   */
  lastCollectedAt: string;
  /**
   * The last successful daily update of the whole catalogue (BR-005-17, AC-16; an ISO instant),
   * from `/auctions/last-update`; null when it could not be read, and the line is then left out.
   * Never the property's own `updatedAt`: that is not the daily update.
   */
  lastUpdate: string | null;
}

type PriceLabel = 'current' | 'list' | 'last';

/**
 * The price card's label and amount. On sale the server's `currentMinimumPrice` (BR-005-19); before
 * the details, Caixa's list price (BR-005-22). Off sale (BR-005-23) the card shows the last round's
 * own minimum bid, never the list price under the "last" label; with no round or no price on it, the
 * list price under its own label. A property off sale that still has a current round keeps the
 * server's price. Money stays the API's string (AR-17).
 */
function priceOf(
  auction: AuctionRecord,
  round: AuctionRound | null,
): { label: PriceLabel; amount: string | null } {
  const server = auction.currentMinimumPrice;
  if (forSale(auction)) {
    return { label: detailsPending(auction) ? 'list' : 'current', amount: server };
  }
  if (auction.currentRound !== null) return { label: 'last', amount: server };
  if (round !== null && round.minimumPrice !== null) {
    return { label: 'last', amount: round.minimumPrice };
  }
  return { label: 'list', amount: server };
}

/**
 * DS-17 (SPEC-005 frame, "Painel de preço"): the price card of the property page. The amount of the
 * round running now (the server's `currentMinimumPrice`, BR-005-19), its discount, the appraisal,
 * the modalidade and the round's date; the RNF-27 notice that bids and payments happen only on
 * Caixa's channels, with the link to the property there; and when the data is from. Money is the
 * API's string (AR-17); every instant is Brasília time through `DateText` (AR-24). The closing line
 * is the last successful daily update (BR-005-17); off sale, the card is muted, the badge is neutral
 * and "Últimos dados coletados em" (BR-005-23) is a line of its own. Nothing here holds state and nothing needs the browser: it renders on the server.
 */
export default function AuctionPricePanel({
  auction,
  lastCollectedAt,
  lastUpdate,
}: AuctionPricePanelProps) {
  const t = useTranslations('auctionParts');
  const labels = useAuctionLabels();
  const offSale = !forSale(auction);
  const pending = detailsPending(auction);
  const discount = hasDiscount(auction) ? formatDiscount(auction) : null;
  const modality = modalityOf(auction);
  const last = offSale ? lastRound(auction) : null;
  const round = auction.currentRound ?? last;
  const { label, amount } = priceOf(auction, last);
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
      value: modality === null ? <NotYetAvailable /> : labels.modality(modality),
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
          <Money value={amount} />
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

      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
        {offSale ? (
          // BR-005-23: since when it is no longer for sale; its own line, apart from the daily update
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ fontVariantNumeric: 'tabular-nums' }}
          >
            {t.rich('price.lastCollected', {
              date: () => <DateText value={lastCollectedAt} withTime />,
            })}
          </Typography>
        ) : null}
        {lastUpdate !== null ? (
          // BR-005-17, AC-16: the last successful daily update, in Brasília time (DS-29)
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ fontVariantNumeric: 'tabular-nums' }}
          >
            {t.rich('price.updatedAt', { date: () => <DateText value={lastUpdate} withTime /> })}
          </Typography>
        ) : null}
      </Box>
    </Card>
  );
}

/**
 * The last auction of an off-sale property that no longer has a current round: the one with the
 * latest date, whatever the order Caixa listed them in. Rounds without a date are ignored unless
 * none has one, then the last listed. null = none known.
 */
function lastRound(auction: AuctionRecord): AuctionRound | null {
  const rounds = auction.rounds ?? [];
  const dated = rounds.filter((round) => round.date !== null);
  if (dated.length === 0) return rounds.at(-1) ?? null;
  return dated.reduce((latest, round) =>
    new Date(round.date as string).getTime() > new Date(latest.date as string).getTime()
      ? round
      : latest,
  );
}
