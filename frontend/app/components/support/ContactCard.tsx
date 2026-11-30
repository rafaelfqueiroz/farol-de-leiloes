'use client';

import MailOutlined from '@mui/icons-material/MailOutlined';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import MuiLink from '@mui/material/Link';
import Skeleton from '@mui/material/Skeleton';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { visuallyHidden } from '@mui/utils';
import { useTranslations } from 'next-intl';
import InlineAlert from '@/app/components/patterns/InlineAlert';
import type { SupportEmail } from './use-support-email';

/** SPEC-009 BR-009-03: the email contact, for everyone, signed in or not. */
export default function ContactCard({ state, retry }: { state: SupportEmail; retry: () => void }) {
  const t = useTranslations('support.contact');
  const tCommon = useTranslations('common');

  return (
    <Card component="section" aria-labelledby="ct-h" sx={{ p: { xs: 2, sm: 3 } }}>
      <Stack spacing={1.5}>
        <Typography id="ct-h" variant="h4" component="h2">
          {t('title')}
        </Typography>
        {state.name === 'failed' ? (
          <InlineAlert
            severity="error"
            role="alert"
            action={
              <Button variant="outlined" onClick={retry}>
                {tCommon('retryAgain')}
              </Button>
            }
          >
            {t('failed')}
          </InlineAlert>
        ) : (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, minWidth: 0 }}>
            <Box
              sx={(theme) => ({
                width: theme.spacing(5.5),
                height: theme.spacing(5.5),
                borderRadius: '50%',
                flexShrink: 0,
                display: 'grid',
                placeItems: 'center',
                bgcolor: 'primary.soft',
                color: 'primary.main',
              })}
            >
              <MailOutlined aria-hidden fontSize="small" />
            </Box>
            {state.name === 'ready' ? (
              <MuiLink
                href={`mailto:${state.email}`}
                variant="subtitle1"
                underline="always"
                sx={(theme) => ({
                  fontWeight: 600,
                  overflowWrap: 'anywhere',
                  minWidth: 0,
                  display: 'inline-flex',
                  alignItems: 'center',
                  minHeight: theme.spacing(5.5),
                })}
              >
                {state.email}
              </MuiLink>
            ) : (
              <Box role="status" sx={{ flex: 1 }}>
                <Box component="span" sx={visuallyHidden}>
                  {t('loading')}
                </Box>
                <Skeleton aria-hidden />
              </Box>
            )}
          </Box>
        )}
        <Typography variant="body2" sx={{ color: 'text.secondary' }}>
          {t('text')}
        </Typography>
      </Stack>
    </Card>
  );
}
