'use client';

import { useState } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import IconButton from '@mui/material/IconButton';
import Link from '@mui/material/Link';
import Typography from '@mui/material/Typography';
import EventOutlined from '@mui/icons-material/EventOutlined';
import FavoriteIcon from '@mui/icons-material/Favorite';
import FavoriteBorderIcon from '@mui/icons-material/FavoriteBorder';
import GavelOutlined from '@mui/icons-material/GavelOutlined';
import ImageOutlined from '@mui/icons-material/ImageOutlined';
import NextLink from 'next/link';
import { useTranslations } from 'next-intl';
import Money from './patterns/Money';
import DateText from './patterns/DateText';
import StatusBadge from './patterns/StatusBadge';
import type { AuctionRecord, AuctionRound } from '@/lib/auction';
import { useAuctionLabels } from './auction/labels';
import {
  cardHeading,
  detailsPending,
  formatDiscount,
  hasDiscount,
  modalityOf,
  occupancyState,
} from '@/lib/auction-view';

interface AuctionCardProps {
  auction: AuctionRecord;
  isFavorite: boolean;
  onToggleFavorite: () => void;
  /**
   * SPEC-007 BR-007-05, DL-007-01: a favourite whose property left the sale. The card is grey, says
   * so in words (DS-10), shows the LAST known minimum bid and date instead of the current ones, and
   * carries a written "Remover dos favoritos" button besides the heart.
   */
  withdrawn?: boolean;
}

/** The last date the property had: the current round's, else the latest round that had one. */
function lastKnownDate(auction: AuctionRecord): string | null {
  const current = auction.currentRound?.date ?? null;
  if (current !== null) return current;
  const dated = (auction.rounds ?? []).filter(
    (round): round is AuctionRound & { date: string } => round.date !== null,
  );
  return dated.at(-1)?.date ?? null;
}

/**
 * SPEC-005 result card (frame "Resultado"): photo, "Tipo em Bairro" and the place, the current
 * minimum bid and the appraisal, the discount and occupancy pills, the modalidade and the current
 * round. Everything the server decides (current round, discount, occupancy) is shown as it came:
 * an unknown value gets its own wording, never zero or "no" (BR-005-22, BR-005-27). The whole card
 * opens the property through the title link's stretched hit area; the heart sits beside that link,
 * not inside it, so the two controls never nest.
 */
export default function AuctionCard({
  auction,
  isFavorite,
  onToggleFavorite,
  withdrawn = false,
}: AuctionCardProps) {
  const t = useTranslations('auctionCard');
  const labels = useAuctionLabels();
  const { title, place } = cardHeading(auction);
  // BR-005-16: no badge for a discount that shows as zero or below (above the appraisal); BR-005-10: truncated
  const discount = hasDiscount(auction) ? formatDiscount(auction) : null;
  const occupancy = occupancyState(auction);
  const modality = modalityOf(auction);
  const roundDate = auction.currentRound?.date ?? null;
  const lastDate = withdrawn ? lastKnownDate(auction) : null;
  const photo = auction.photoUrls[0] ?? auction.imageUrl;
  // the address that failed to load, so a card handed another photo tries it (never DOM mutation)
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null);
  const showPhoto = photo !== null && photo !== failedPhoto;
  const heartLabel = t(isFavorite ? 'favoriteProperty.remove' : 'favoriteProperty.add', { title });

  return (
    <Card
      component="article"
      sx={(theme) => ({
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        minWidth: 0,
        transition: 'box-shadow 0.2s',
        ...(withdrawn && { bgcolor: 'background.muted' }),
        '&:hover': { boxShadow: 4 },
        '&:has(a:focus-visible)': {
          outline: `${theme.spacing(0.25)} solid ${theme.palette.primary.main}`,
          outlineOffset: theme.spacing(0.25),
        },
      })}
    >
      <Box
        sx={{
          position: 'relative',
          aspectRatio: '16 / 10',
          overflow: 'hidden',
          bgcolor: 'background.muted',
          borderBottom: 1,
          borderColor: 'divider',
        }}
      >
        {showPhoto ? (
          // eslint-disable-next-line @next/next/no-img-element -- Caixa-hosted photos on hosts we do not control: next/image would route them through our optimizer (SC-24) and needs every host allow-listed
          <img
            src={photo}
            alt={t('photoAlt', { title })}
            loading="lazy"
            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
            onError={() => setFailedPhoto(photo)}
          />
        ) : (
          <Box
            sx={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 0.5,
              color: 'text.secondary',
            }}
          >
            <ImageOutlined aria-hidden fontSize="large" />
            <Typography variant="caption" color="text.secondary">
              {t('photoMissing')}
            </Typography>
          </Box>
        )}
        <IconButton
          onClick={onToggleFavorite}
          aria-pressed={isFavorite}
          aria-label={heartLabel}
          sx={{
            position: 'absolute',
            top: (theme) => theme.spacing(1),
            right: (theme) => theme.spacing(1),
            zIndex: 2,
            bgcolor: 'background.paper',
            color: isFavorite ? 'error.main' : 'text.secondary',
            '&:hover': { bgcolor: 'background.paper', color: 'error.main' },
          }}
        >
          {isFavorite ? <FavoriteIcon aria-hidden /> : <FavoriteBorderIcon aria-hidden />}
        </IconButton>
      </Box>

      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, p: 2, flex: 1, minWidth: 0 }}>
        <Box>
          <Typography variant="h5" component="h3">
            <Link
              component={NextLink}
              href={`/auction/${encodeURIComponent(auction.code)}`}
              color="text.primary"
              underline="none"
              sx={{
                '&::after': { content: '""', position: 'absolute', inset: 0, zIndex: 1 },
                '&:focus-visible': { outline: 'none' },
              }}
            >
              {title}
            </Link>
          </Typography>
          {place !== null && (
            <Typography variant="body2" color="text.secondary">
              {place}
            </Typography>
          )}
        </Box>

        <Box sx={{ display: 'flex', flexDirection: 'column' }}>
          <Typography variant="caption" color="text.secondary">
            {withdrawn ? t('lastMinimumBid') : t('currentMinimumBid')}
          </Typography>
          <Typography variant="metric" component="p">
            <Money value={auction.currentMinimumPrice} />
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {t('appraisalValue')} <Money value={auction.appraisalPrice} />
          </Typography>
        </Box>

        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
          {withdrawn ? (
            <StatusBadge status="neutral" label={t('withdrawn')} />
          ) : (
            <>
              {discount !== null && (
                <StatusBadge status="onTime" label={t('discount', { percent: discount })} />
              )}
              {occupancy.kind === 'unknown' ? (
                <StatusBadge status="cancelled" label={t('occupancy.unknown')} />
              ) : (
                <StatusBadge
                  status={occupancy.value === 'UNOCCUPIED' ? 'done' : 'neutral'}
                  label={t(`occupancy.${occupancy.value}`)}
                />
              )}
            </>
          )}
        </Box>

        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5, mt: 'auto', pt: 1 }}>
          {modality !== null && (
            <Typography
              variant="body2"
              color="text.secondary"
              sx={{ display: 'flex', alignItems: 'center', gap: 1 }}
            >
              <GavelOutlined aria-hidden fontSize="small" />
              {labels.modality(modality)}
            </Typography>
          )}
          <Typography
            variant="body2"
            sx={{ display: 'flex', alignItems: 'center', gap: 1, fontWeight: 600 }}
          >
            <EventOutlined aria-hidden fontSize="small" />
            <span>
              {withdrawn
                ? lastDate !== null
                  ? t.rich('lastDate', { date: () => <DateText value={lastDate} withTime /> })
                  : t('lastDateUnknown')
                : roundDate !== null && auction.currentRound !== null
                  ? t.rich('roundOn', {
                      label: auction.currentRound.label,
                      date: () => <DateText value={roundDate} withTime />,
                    })
                  : modality === 'DIRECT_ONLINE_SALES' && !detailsPending(auction)
                    ? t('noDate')
                    : t('dateNotAvailable')}
            </span>
          </Typography>
        </Box>

        {withdrawn && (
          <Button
            variant="outlined"
            onClick={onToggleFavorite}
            startIcon={<FavoriteIcon aria-hidden />}
            // above the title link's stretched hit area, so the button takes its own taps
            sx={{ position: 'relative', zIndex: 2, alignSelf: 'flex-start' }}
          >
            {t('removeFromFavorites')}
          </Button>
        )}
      </Box>
    </Card>
  );
}
