import CancelOutlined from '@mui/icons-material/CancelOutlined';
import CheckCircleOutline from '@mui/icons-material/CheckCircleOutline';
import Box from '@mui/material/Box';
import Typography from '@mui/material/Typography';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { AuctionRecord } from '@/lib/auction';
import {
  cardHeading,
  detailsPending,
  expenseState,
  forSale,
  occupancyState,
  paymentState,
} from '@/lib/auction-view';
import AuctionDetailHeader from './AuctionDetailHeader';
import AuctionPricePanel from './AuctionPricePanel';
import AuctionRounds from './AuctionRounds';
import CaixaText from './CaixaText';
import DetailSection from './DetailSection';
import DocumentRow from './DocumentRow';
import { useAuctionLabels } from './labels';
import MatriculaRow from './MatriculaRow';
import NotYetAvailable from './NotYetAvailable';
import PhotoGallery from './PhotoGallery';
import StatusRow from './StatusRow';
import DateText from '../patterns/DateText';
import InlineAlert from '../patterns/InlineAlert';
import PageShell from '../patterns/PageShell';
import StatusBadge from '../patterns/StatusBadge';

const PAYMENT_METHODS = ['OWN_RESOURCES', 'FGTS', 'FINANCING'] as const;

export interface AuctionDetailProps {
  auction: AuctionRecord;
  /**
   * The last successful daily update of the catalogue, an ISO instant (BR-005-17, AC-16); null when
   * it could not be read: the price card then leaves the line out.
   */
  lastUpdate: string | null;
}

/**
 * DS-30 (SPEC-005 frame `property.html`, BR-005-18..28): the public property page, composed from
 * the parts. A server-rendered tree (only the header and the rounds table are client components).
 * Every section keeps the three states apart (BR-004-15, BR-005-22): `null` is "Ainda não
 * disponível", an empty list is Caixa's "Não informado", a value is shown. The price card reads the
 * server's current round (#197); Caixa is linked only through `caixaListingUrl`, inside
 * `AuctionPricePanel`; nothing else here turns a stored address into a link (SC-17, SC-24). A
 * property off sale stays reachable, marked as such, with its last data (BR-005-23). The
 * matrícula is a button that issues its own link on the click (`MatriculaRow`, BR-005-28).
 */
export default function AuctionDetail({ auction, lastUpdate }: AuctionDetailProps) {
  const t = useTranslations('auctionDetail');
  const pending = detailsPending(auction);
  const offSale = !forSale(auction);
  const { title, place } = cardHeading(auction);
  const heading = place ? `${title}, ${place}` : title;
  // off sale (BR-005-23): when a daily list last held the property, else when the record last changed
  const lastCollectedAt = auction.lastSeenAt ?? auction.updatedAt;

  return (
    // DS-14: the AppShell owns <main>; the page sets no width or padding of its own
    <PageShell width="app">
      {offSale ? (
        <InlineAlert severity="warning" title={t('offSale.title')}>
          {t.rich('offSale.text', { date: () => <DateText value={lastCollectedAt} /> })}
        </InlineAlert>
      ) : null}
      <AuctionDetailHeader auction={auction} />
      {pending && !offSale ? <InlineAlert severity="info">{t('pending')}</InlineAlert> : null}

      <Box
        sx={{
          display: 'grid',
          gap: 3,
          alignItems: 'start',
          gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 1fr) 22.5rem' },
          gridTemplateAreas: {
            xs: '"gallery" "panel" "sections"',
            lg: '"gallery panel" "sections panel"',
          },
        }}
      >
        <Box sx={{ gridArea: 'gallery', minWidth: 0 }}>
          {/* SC-18, BR-004-22: our own copies only; the Caixa-hosted `imageUrl` is not shown here */}
          <PhotoGallery photos={auction.photoUrls} title={heading} />
        </Box>
        <Box sx={{ gridArea: 'panel', minWidth: 0, position: { lg: 'sticky' }, top: { lg: 16 } }}>
          <AuctionPricePanel
            auction={auction}
            lastCollectedAt={lastCollectedAt}
            lastUpdate={lastUpdate}
          />
        </Box>
        <Box
          sx={{
            gridArea: 'sections',
            display: 'flex',
            flexDirection: 'column',
            gap: 3,
            minWidth: 0,
          }}
        >
          <AuctionRounds rounds={auction.rounds} />
          <PaymentSection auction={auction} />
          <OccupancySection auction={auction} />
          <ExpensesSection auction={auction} />
          <DescriptionSection auction={auction} pending={pending} />
          <DocumentsSection auction={auction} pending={pending} />
        </Box>
      </Box>
    </PageShell>
  );
}

function PaymentSection({ auction }: { auction: AuctionRecord }) {
  const t = useTranslations('auctionDetail.payment');
  const labels = useAuctionLabels();
  const state = paymentState(auction);
  let body: ReactNode;
  if (state.kind === 'unknown') body = <NotYetAvailable />;
  else if (state.kind === 'none') body = <CaixaText text={null} />;
  else {
    body = (
      <Box component="ul" sx={{ m: 0, p: 0, listStyle: 'none' }}>
        {PAYMENT_METHODS.map((method) => {
          const accepted = state.value.includes(method);
          return (
            <li key={method}>
              <StatusRow
                label={labels.paymentMethod(method)}
                status={accepted ? 'onTime' : 'neutral'}
                statusLabel={t(accepted ? 'accepted' : 'notAccepted')}
                icon={accepted ? <CheckCircleOutline /> : <CancelOutlined />}
              />
            </li>
          );
        })}
      </Box>
    );
  }
  return <DetailSection title={t('title')}>{body}</DetailSection>;
}

function OccupancySection({ auction }: { auction: AuctionRecord }) {
  const t = useTranslations('auctionDetail.occupancy');
  const tCard = useTranslations('auctionCard.occupancy');
  const state = occupancyState(auction);
  return (
    <DetailSection title={t('title')}>
      {state.kind === 'unknown' ? (
        // BR-005-27: said as such, never as "occupied" or "unoccupied"
        <StatusBadge status="neutral" label={tCard('unknown')} />
      ) : (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75, alignItems: 'flex-start' }}>
          <StatusBadge
            status={state.value === 'UNOCCUPIED' ? 'onTime' : 'late'}
            label={tCard(state.value)}
          />
          <Typography variant="caption" color="text.secondary">
            {t('asReported')}
          </Typography>
        </Box>
      )}
    </DetailSection>
  );
}

function ExpensesSection({ auction }: { auction: AuctionRecord }) {
  const t = useTranslations('auctionDetail.expenses');
  const tParts = useTranslations('auctionParts');
  const state = expenseState(auction);
  let body: ReactNode;
  if (state.kind === 'unknown') body = <NotYetAvailable />;
  else if (state.kind === 'none') {
    // BR-005-20: IPTU and condominium say "Não informado", never a guessed default
    body = (
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <CaixaText label={t('taxes')} text={null} />
        <CaixaText label={t('condominium')} text={null} />
      </Box>
    );
  } else {
    body = (
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        {state.value.map((rule, index) => (
          <CaixaText
            key={`${rule.type}-${index}`}
            label={rule.type}
            text={rule.description}
            caption={false}
          />
        ))}
        <Typography variant="caption" color="text.secondary">
          {tParts('caixaText.caption')}
        </Typography>
      </Box>
    );
  }
  return <DetailSection title={t('title')}>{body}</DetailSection>;
}

function DescriptionSection({ auction, pending }: { auction: AuctionRecord; pending: boolean }) {
  const t = useTranslations('auctionDetail.description');
  let body: ReactNode;
  if (pending && auction.description === null) body = <NotYetAvailable />;
  else if (pending) {
    // before the details, the short text the list carries; the full one comes with them
    body = (
      <>
        <CaixaText text={auction.description} caption={false} />
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
          {t('listOnly')}
        </Typography>
      </>
    );
  } else body = <CaixaText text={auction.description} />;
  return <DetailSection title={t('title')}>{body}</DetailSection>;
}

function DocumentsSection({ auction, pending }: { auction: AuctionRecord; pending: boolean }) {
  const t = useTranslations('auctionDetail.documents');
  const { edital, matricula } = auction.documents;
  let body: ReactNode;
  if (pending) body = <NotYetAvailable />;
  else {
    // BR-005-21: a document that is not available says so; the edital is a public link, the
    // matrícula a button that asks for its own link on the click (BR-005-28, SC-18)
    body = (
      <>
        {edital.available ? (
          <DocumentRow name={t('edital')} retrievedAt={edital.retrievedAt} href={edital.url} />
        ) : (
          <DocumentRow name={t('edital')} missing={t('editalMissing')} />
        )}
        {matricula.available ? (
          <MatriculaRow code={auction.code} retrievedAt={matricula.retrievedAt} />
        ) : (
          // a legacy copy is not linked by the API (SC-18): never "Caixa did not publish it"
          <DocumentRow
            name={t('matricula')}
            missing={matricula.withheld ? t('matriculaWithheld') : t('matriculaMissing')}
          />
        )}
      </>
    );
  }
  return <DetailSection title={t('title')}>{body}</DetailSection>;
}
