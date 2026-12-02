'use client';

import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { useTranslations } from 'next-intl';
import type { AuctionRound } from '@/lib/auction';
import { roundStatus, type RoundStatus } from '@/lib/auction-view';
import CaixaText from './CaixaText';
import DetailSection from './DetailSection';
import NotYetAvailable from './NotYetAvailable';
import DataTable, { type DataColumn } from '../patterns/DataTable';
import DateText from '../patterns/DateText';
import Money from '../patterns/Money';
import StatusBadge, { type Status } from '../patterns/StatusBadge';

export interface AuctionRoundsProps {
  /** null = no round known yet (BR-005-22); the API never sends an empty list (if it did: "Não informado"). */
  rounds: readonly AuctionRound[] | null;
}

const STATUS: Record<RoundStatus, Status> = {
  current: 'onTime',
  past: 'done',
  upcoming: 'neutral',
};

/**
 * DS-17, DS-30 (SPEC-005 frame "Leilões do imóvel", BR-005-19): every round with its minimum price
 * and its date, the round running now marked. A table where there is room and cards below it
 * (`DataTable`, DS-13). Which round is current or past is the server's flag (its clock, at the time
 * of the request): the browser compares no dates. Money stays the API's string (AR-17) through
 * `Money`; dates go through `DateText` in Brasília time (DS-29), the zone said once for the section
 * (BR-003-23), not after every time. Client component because `DataTable` takes render functions.
 */
export default function AuctionRounds({ rounds }: AuctionRoundsProps) {
  const t = useTranslations('auctionParts.rounds');

  if (rounds === null) {
    return (
      <DetailSection title={t('title')}>
        <NotYetAvailable />
      </DetailSection>
    );
  }

  // BR-005-22: an empty list is "published none", not an empty table.
  if (rounds.length === 0) {
    return (
      <DetailSection title={t('title')}>
        <CaixaText text={null} />
      </DetailSection>
    );
  }

  // The DTO does not promise unique labels: the position keeps two equal ones apart.
  const keys = new Map(rounds.map((round, index) => [round, `${index}:${round.label}`]));

  const status = (round: AuctionRound) => (
    <StatusBadge status={STATUS[roundStatus(round)]} label={t(`status.${roundStatus(round)}`)} />
  );
  const when = (round: AuctionRound) =>
    round.date === null ? (
      <Typography variant="body2" component="span" color="text.secondary">
        {t('openEnded')}
      </Typography>
    ) : (
      <DateText value={round.date} withTime zoneMarker={false} />
    );

  const columns: DataColumn<AuctionRound>[] = [
    { id: 'label', header: t('columns.round'), cell: (round) => round.label },
    {
      id: 'price',
      header: t('columns.price'),
      align: 'right',
      cell: (round) => <Money value={round.minimumPrice} />,
    },
    { id: 'date', header: t('columns.date'), cell: when },
    { id: 'status', header: t('columns.status'), cell: status },
  ];

  return (
    <DetailSection title={t('title')} note={t('zone')}>
      <DataTable
        caption={t('caption')}
        columns={columns}
        rows={rounds}
        rowKey={(round) => keys.get(round) ?? round.label}
        cardLabel={(round) => round.label}
        renderCard={(round) => (
          <>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}>
              <Typography variant="subtitle1" component="span">
                {round.label}
              </Typography>
              {status(round)}
            </Box>
            <Typography variant="subtitle1" component="span">
              <Money value={round.minimumPrice} />
            </Typography>
            <Typography variant="body2" component="span" color="text.secondary">
              {when(round)}
            </Typography>
          </>
        )}
      />
    </DetailSection>
  );
}
