'use client';

import ExpandMoreOutlined from '@mui/icons-material/ExpandMoreOutlined';
import Accordion from '@mui/material/Accordion';
import AccordionDetails from '@mui/material/AccordionDetails';
import AccordionSummary from '@mui/material/AccordionSummary';
import Box from '@mui/material/Box';
import MuiLink from '@mui/material/Link';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';

export const FAQ_IDS = ['saleTypes', 'noBids', 'personas', 'plans', 'contact', 'privacy'] as const;
type FaqId = (typeof FAQ_IDS)[number];

const SALE_TYPES = ['directSale', 'sfi', 'openBid', 'onlineSale'] as const;
const PERSONAS = ['searcher', 'advisor', 'investor', 'selfAdvised'] as const;

const strong = (chunks: ReactNode) => <strong>{chunks}</strong>;

function Paragraph({ children }: { children: ReactNode }) {
  return <Typography variant="body2">{children}</Typography>;
}

function List({ children }: { children: ReactNode[] }) {
  return (
    <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
      {children}
    </Box>
  );
}

function Item({ children }: { children: ReactNode }) {
  return (
    <Typography component="li" variant="body2">
      {children}
    </Typography>
  );
}

function Answer({ id, email }: { id: FaqId; email: string }) {
  const t = useTranslations('support.faq');
  const pageLink = (href: string) => {
    const InPageLink = (chunks: ReactNode) => (
      <MuiLink component={Link} href={href} underline="always">
        {chunks}
      </MuiLink>
    );
    return InPageLink;
  };

  if (id === 'saleTypes') {
    return (
      <>
        <Paragraph>{t('saleTypes.intro')}</Paragraph>
        <List>
          {SALE_TYPES.map((type) => (
            <Item key={type}>{t.rich(`saleTypes.${type}`, { strong })}</Item>
          ))}
        </List>
        <Paragraph>{t('saleTypes.outro')}</Paragraph>
      </>
    );
  }
  if (id === 'personas') {
    return (
      <>
        <List>
          {PERSONAS.map((persona) => (
            <Item key={persona}>{t.rich(`personas.${persona}`, { strong })}</Item>
          ))}
        </List>
        <Paragraph>{t('personas.outro')}</Paragraph>
      </>
    );
  }
  if (id === 'contact') {
    return (
      <>
        <Paragraph>{t.rich('contact.answer', { strong, email })}</Paragraph>
        <Paragraph>{t('contact.noChat')}</Paragraph>
      </>
    );
  }
  if (id === 'privacy') {
    return (
      <Paragraph>
        {t.rich('privacy.answer', { strong, email, link: pageLink('/profile/privacidade') })}
      </Paragraph>
    );
  }
  if (id === 'plans') {
    // BR-009-02: no price, limit or feature here, only the page that holds them
    return <Paragraph>{t.rich('plans.answer', { link: pageLink('/plans') })}</Paragraph>;
  }
  return <Paragraph>{t('noBids.answer')}</Paragraph>;
}

export interface FaqProps {
  /** The support address, or the words that stand in for it while it is not known. */
  email: string;
  /** A visitor finds the first answer open (frame "Visitante"). */
  openFirst: boolean;
}

/**
 * SPEC-009 BR-009-01, BR-009-02: the frequently asked questions, public. The text is the draft of
 * the approved frames: no price, limit or plan feature.
 */
export default function Faq({ email, openFirst }: FaqProps) {
  const t = useTranslations('support');
  // until the person opens or closes one, who they are decides
  const [chosen, setChosen] = useState<ReadonlySet<FaqId> | null>(null);
  const open = chosen ?? new Set<FaqId>(openFirst ? [FAQ_IDS[0]] : []);

  const toggle = (id: FaqId, expanded: boolean) => {
    const next = new Set(open);
    if (expanded) next.add(id);
    else next.delete(id);
    setChosen(next);
  };

  return (
    <Stack component="section" spacing={1.5} aria-labelledby="faq-h">
      <Typography id="faq-h" variant="h3" component="h2">
        {t('faqHeading')}
      </Typography>
      <Box>
        {FAQ_IDS.map((id) => (
          <Accordion
            key={id}
            disableGutters
            expanded={open.has(id)}
            onChange={(_event, expanded) => toggle(id, expanded)}
            sx={(theme) => ({
              border: 1,
              borderColor: 'divider',
              boxShadow: 'none',
              mb: 1,
              borderRadius: `${theme.shape.panelRadius}px`,
              '&::before': { display: 'none' },
              '&:first-of-type, &:last-of-type': {
                borderRadius: `${theme.shape.panelRadius}px`,
              },
            })}
          >
            <AccordionSummary
              id={`faq-${id}`}
              aria-controls={`faq-${id}-answer`}
              expandIcon={<ExpandMoreOutlined />}
            >
              <Typography variant="subtitle1" component="span" sx={{ fontWeight: 600 }}>
                {t(`faq.${id}.question`)}
              </Typography>
            </AccordionSummary>
            <AccordionDetails>
              <Stack spacing={1.25}>
                <Answer id={id} email={email} />
              </Stack>
            </AccordionDetails>
          </Accordion>
        ))}
      </Box>
    </Stack>
  );
}
