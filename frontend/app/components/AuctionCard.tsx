'use client';

import { useState } from 'react';
import Box from '@mui/material/Box';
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
import type { AuctionRecord } from '@/lib/auction';
import { cardHeading, formatDiscount, occupancyState } from '@/lib/auction-view';

interface AuctionCardProps {
  auction: AuctionRecord;
  isFavorite: boolean;
  onToggleFavorite: () => void;
}

const MODALITIES = ['SFI_AUCTION', 'OPEN_BIDDING', 'DIRECT_ONLINE_SALES', 'ONLINE_SALES'] as const;
const PAYMENT_METHODS = ['OWN_RESOURCES', 'FGTS', 'FINANCING'] as const;

function isOneOf<T extends string>(list: readonly T[], value: string): value is T {
  return (list as readonly string[]).includes(value);
}

/**
 * DS-28: one wording for the modalidade and the payment methods, shared by the card and the
 * detail page. A code the catalogue does not know shows as it came from Caixa.
 */
export function useAuctionLabels() {
  const t = useTranslations('auctionCard');
  return {
    modality: (value: string) => (isOneOf(MODALITIES, value) ? t(`modality.${value}`) : value),
    paymentMethod: (value: string) =>
      isOneOf(PAYMENT_METHODS, value) ? t(`paymentMethod.${value}`) : value,
  };
}

/**
 * SPEC-005 result card (frame "Resultado"): photo, "Tipo em Bairro" and the place, the current
 * minimum bid and the appraisal, the discount and occupancy pills, the modalidade and the current
 * round. Everything the server decides (current round, discount, occupancy) is shown as it came:
 * an unknown value gets its own wording, never zero or "no" (BR-005-22, BR-005-27). The whole card
 * opens the property through the title link's stretched hit area; the heart sits beside that link,
 * not inside it, so the two controls never nest.
 */
export default function AuctionCard({ auction, isFavorite, onToggleFavorite }: AuctionCardProps) {
  const t = useTranslations('auctionCard');
  const labels = useAuctionLabels();
  const { title, place } = cardHeading(auction);
  const discount = formatDiscount(auction);
  const occupancy = occupancyState(auction);
  const phase = auction.currentPhase ?? auction.phases[auction.phases.length - 1];
  const roundDate = auction.currentRound?.date ?? null;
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
            {t('currentMinimumBid')}
          </Typography>
          <Typography variant="metric" component="p">
            <Money value={auction.currentMinimumPrice} />
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {t('appraisalValue')} <Money value={auction.appraisalPrice} />
          </Typography>
        </Box>

        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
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
        </Box>

        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5, mt: 'auto', pt: 1 }}>
          {phase !== undefined && (
            <Typography
              variant="body2"
              color="text.secondary"
              sx={{ display: 'flex', alignItems: 'center', gap: 1 }}
            >
              <GavelOutlined aria-hidden fontSize="small" />
              {labels.modality(phase.modality)}
            </Typography>
          )}
          <Typography
            variant="body2"
            sx={{ display: 'flex', alignItems: 'center', gap: 1, fontWeight: 600 }}
          >
            <EventOutlined aria-hidden fontSize="small" />
            <span>
              {roundDate !== null && auction.currentRound !== null
                ? t.rich('roundOn', {
                    label: auction.currentRound.label,
                    date: () => <DateText value={roundDate} withTime />,
                  })
                : t('noDate')}
            </span>
          </Typography>
        </Box>
      </Box>
    </Card>
  );
}
