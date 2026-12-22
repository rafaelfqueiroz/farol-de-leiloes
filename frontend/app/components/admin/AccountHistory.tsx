'use client';

import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useTranslations } from 'next-intl';
import DateText from '@/app/components/patterns/DateText';
import StatusBadge from '@/app/components/patterns/StatusBadge';
import type { HistoryEntry } from './accounts-api';

/**
 * SPEC-009 BR-009-17 (frame "Registro: desativada"): every deactivation, reactivation and closure on the holder's request (BR-009-22), newest
 * first: who, when and why. Brasília time, said once in the card. The reason and the note are
 * text a person typed and are shown as text (BR-009-11). A text removed with the deleted account
 * (`null`, SPEC-010 BR-010-15) says so; a reactivation with no note ('') shows nothing.
 */
export default function AccountHistory({ entries }: { entries: readonly HistoryEntry[] }) {
  const t = useTranslations('adminAccounts.history');

  return (
    <Card component="section" aria-labelledby="hist-h" sx={{ p: { xs: 2, sm: 3 } }}>
      <Stack spacing={2}>
        <Box>
          <Typography id="hist-h" variant="h3" component="h2">
            {t('title')}
          </Typography>
          <Typography variant="body2" sx={{ color: 'text.secondary' }}>
            {t('description')}
          </Typography>
        </Box>
        {entries.length === 0 ? (
          <Typography variant="body2" sx={{ color: 'text.secondary' }}>
            {t('empty')}
          </Typography>
        ) : (
          <Box component="ul" sx={{ m: 0, p: 0, listStyle: 'none' }}>
            {entries.map((entry, index) => (
              <Box
                component="li"
                key={`${entry.at}-${entry.action}`}
                sx={{
                  py: 1.5,
                  borderTop: index === 0 ? 0 : 1,
                  borderColor: 'divider',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 0.5,
                }}
              >
                <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.5 }}>
                  {entry.action === 'reactivated' ? (
                    <StatusBadge status="onTime" label={t('reactivated')} />
                  ) : (
                    <StatusBadge
                      status="late"
                      label={entry.action === 'closed' ? t('closed') : t('deactivated')}
                    />
                  )}
                  <Typography variant="body2">
                    {t.rich('by', {
                      name: entry.adminName ?? t('unknownAdmin'),
                      strong: (chunks) => <strong>{chunks}</strong>,
                    })}
                  </Typography>
                  <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                    <DateText value={entry.at} withTime zoneMarker={false} />
                  </Typography>
                </Box>
                {entry.reason === null ? (
                  <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                    {entry.action === 'reactivated' ? t('noteRemoved') : t('reasonRemoved')}
                  </Typography>
                ) : entry.reason ? (
                  <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
                    <Box component="span" sx={{ color: 'text.secondary' }}>
                      {entry.action === 'reactivated' ? t('note') : t('reason')}
                    </Box>{' '}
                    {entry.reason}
                  </Typography>
                ) : null}
              </Box>
            ))}
          </Box>
        )}
      </Stack>
    </Card>
  );
}
