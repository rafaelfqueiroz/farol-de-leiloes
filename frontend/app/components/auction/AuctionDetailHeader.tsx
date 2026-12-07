'use client';

import FavoriteIcon from '@mui/icons-material/Favorite';
import FavoriteBorderIcon from '@mui/icons-material/FavoriteBorder';
import Breadcrumbs from '@mui/material/Breadcrumbs';
import IconButton from '@mui/material/IconButton';
import Link from '@mui/material/Link';
import Typography from '@mui/material/Typography';
import NextLink from 'next/link';
import { useTranslations } from 'next-intl';
import { useFavorites } from '@/app/contexts/FavoritesContext';
import type { AuctionRecord } from '@/lib/auction';
import { addressLineOf, cardHeading, forSale, modalityOf, reminderDates } from '@/lib/auction-view';
import ReminderButton from '../ReminderButton';
import { useAuctionLabels } from './labels';
import PageHeader from '../patterns/PageHeader';

export interface AuctionDetailHeaderProps {
  auction: AuctionRecord;
}

/**
 * DS-17, DS-30 (SPEC-005 frame "Imóvel ativo"): the property page's identity and actions. The
 * heading names the type, neighbourhood and city/UF (`cardHeading`, never an invented type); the
 * line under it gives the code and the modalidade, and the next one the address (street and CEP,
 * BR-005-18; a DS-30 deviation: the frame draws none; a missing street reads
 * "Logradouro não informado", BR-005-20, a missing zip code "CEP ainda não disponível", BR-005-22); the
 * way back is a plain link to /search, with
 * no parameter read from the address (#130). The favourite is offered to a visitor too: the click
 * goes to the favourites context, which opens the account prompt and saves nothing (BR-005-02,
 * AR-51). "Criar lembrete" is `ReminderButton` (the visitor's click opens the same prompt) and is
 * offered only for a property for sale (owner decision i, BR-005-23) that has a date left to
 * remind (SPEC-007 BR-007-13); the dialog offers those dates. "Simular viabilidade" and "Análise jurídica" are not here: they
 * have no destination yet.
 */
export default function AuctionDetailHeader({ auction }: AuctionDetailHeaderProps) {
  const t = useTranslations('auctionDetail');
  const tCard = useTranslations('auctionCard');
  const labels = useAuctionLabels();
  const { isFavorite, toggleFavorite } = useFavorites();
  const favorite = isFavorite(auction.code);
  const { title, place } = cardHeading(auction);
  const heading = place ? `${title}, ${place}` : title;
  const modality = modalityOf(auction);
  const dates = reminderDates(auction);
  // BR-005-18, BR-005-20, BR-005-22: each part says what is true of it. A missing street is "não
  // informado" (Caixa published none, BR-005-20); a missing zip code is "ainda não disponível" (the
  // importer does not collect it yet, BR-005-22). Text nodes only: what Caixa published is never
  // interpreted as markup (SC-17).
  const address = addressLineOf(auction);
  const addressSummary = t('address.line', {
    value: [
      address.street ?? t('address.noStreet'),
      address.zipcode
        ? t('address.zipcode', { zipcode: address.zipcode })
        : t('address.zipcodeUnavailable'),
    ].join(' · '),
  });

  const breadcrumbs = (
    <Breadcrumbs aria-label={t('breadcrumbs.label')}>
      <Link
        component={NextLink}
        href="/search"
        variant="body2"
        underline="hover"
        color="text.secondary"
      >
        {t('breadcrumbs.search')}
      </Link>
      <Typography variant="body2" aria-current="page" sx={{ color: 'text.primary' }}>
        {heading}
      </Typography>
    </Breadcrumbs>
  );

  return (
    <PageHeader
      title={heading}
      summary={
        <>
          {modality
            ? t('summary', { code: auction.code, modality: labels.modality(modality) })
            : t('summaryNoModality', { code: auction.code })}
          <Typography component="span" variant="body2" sx={{ display: 'block', mt: 0.5 }}>
            {addressSummary}
          </Typography>
        </>
      }
      breadcrumbs={breadcrumbs}
      actions={
        <>
          {/* owner decision i: a property off sale keeps the heart and loses the reminder; so does
              one with no date left to remind (SPEC-007 BR-007-13, frame s6) */}
          {forSale(auction) && dates.length > 0 ? (
            <ReminderButton auctionCode={auction.code} auctionTitle={heading} rounds={dates} />
          ) : null}
          <IconButton
            aria-label={favorite ? tCard('favorite.remove') : tCard('favorite.add')}
            aria-pressed={favorite}
            onClick={() => toggleFavorite(auction)}
            sx={{
              width: 44,
              height: 44,
              color: favorite ? 'error.main' : 'action.active',
              '&:hover': { color: 'error.main', backgroundColor: 'action.hover' },
            }}
          >
            {favorite ? <FavoriteIcon /> : <FavoriteBorderIcon />}
          </IconButton>
        </>
      }
    />
  );
}
