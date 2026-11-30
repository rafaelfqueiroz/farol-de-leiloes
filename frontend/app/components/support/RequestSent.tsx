'use client';

import CheckCircleOutlined from '@mui/icons-material/CheckCircleOutlined';
import ContentCopyOutlined from '@mui/icons-material/ContentCopyOutlined';
import ScheduleOutlined from '@mui/icons-material/ScheduleOutlined';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import InlineAlert from '@/app/components/patterns/InlineAlert';
import type { SupportRequestFormValues } from '@/lib/forms/support-request-form';

export interface SentRequest extends SupportRequestFormValues {
  protocol: string;
  confirmationSent: boolean;
}

export interface RequestSentProps {
  request: SentRequest;
  /** The account's address, where the confirmation goes. */
  accountEmail: string;
  onAnother: () => void;
}

function CopyRow({ label, value }: { label: string; value: string }) {
  return (
    <Box>
      <Typography component="dt" variant="caption" sx={{ color: 'text.secondary' }}>
        {label}
      </Typography>
      {/* BR-009-11: the person's own words, as text */}
      <Typography
        component="dd"
        variant="body2"
        sx={{ m: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
      >
        {value}
      </Typography>
    </Box>
  );
}

/**
 * SPEC-009 BR-009-06, BR-009-07 (frames "Solicitação enviada" and "E-mail não saiu"): the
 * protocol, whether the confirmation is out, and a copy of what was sent. It takes the form's
 * place, and its title takes focus so the change is heard.
 */
export default function RequestSent({ request, accountEmail, onAnother }: RequestSentProps) {
  const t = useTranslations('support.sent');
  const heading = useRef<HTMLHeadingElement>(null);
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle');
  const sent = request.confirmationSent;

  useEffect(() => {
    heading.current?.focus();
  }, []);

  const copyProtocol = async () => {
    try {
      await navigator.clipboard.writeText(request.protocol);
      setCopy('copied');
    } catch {
      // no clipboard permission: the number is on screen to select
      setCopy('failed');
    }
  };

  return (
    <Stack spacing={2}>
      <Typography ref={heading} id="fm-h" variant="h4" component="h2" tabIndex={-1}>
        {sent ? t('heading') : t('pendingHeading')}
      </Typography>
      <InlineAlert
        severity={sent ? 'success' : 'warning'}
        role="status"
        icon={sent ? <CheckCircleOutlined /> : <ScheduleOutlined />}
        title={sent ? t('title') : t('pendingTitle')}
      >
        {sent ? t('text', { email: accountEmail }) : t('pendingText')}
      </InlineAlert>
      <Box
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 1.5,
          p: 1.5,
          border: 1,
          borderColor: 'border.control',
          borderRadius: 1,
          bgcolor: 'background.muted',
        }}
      >
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="caption" component="p" sx={{ color: 'text.secondary' }}>
            {t('protocolLabel')}
          </Typography>
          <Typography variant="h3" component="p" sx={{ fontVariantNumeric: 'tabular-nums' }}>
            {request.protocol}
          </Typography>
          {/* always there, so what it comes to say is announced; empty it takes no room */}
          <Typography role="status" variant="caption" component="p">
            {copy === 'copied' ? t('copied') : copy === 'failed' ? t('copyFailed') : null}
          </Typography>
        </Box>
        <Button
          variant="outlined"
          startIcon={<ContentCopyOutlined />}
          onClick={() => void copyProtocol()}
          sx={{ bgcolor: 'background.paper' }}
        >
          {t('copy')}
        </Button>
      </Box>
      <Box sx={{ p: 1.5, border: 1, borderColor: 'divider', borderRadius: 1 }}>
        <Typography variant="subtitle2" component="p">
          {t('copyTitle')}
        </Typography>
        <Stack component="dl" spacing={1.25} sx={{ m: 0, mt: 1 }}>
          <CopyRow label={t('subject')} value={request.subject} />
          <CopyRow label={t('message')} value={request.message} />
          <CopyRow
            label={t('access')}
            value={request.allowDataAccess ? t('allowed') : t('notAllowed')}
          />
        </Stack>
      </Box>
      <Stack direction="row" useFlexGap spacing={1} sx={{ flexWrap: 'wrap' }}>
        <Button variant="outlined" href="#mine">
          {t('seeMine')}
        </Button>
        <Button variant="text" onClick={onAnother}>
          {t('another')}
        </Button>
      </Stack>
    </Stack>
  );
}
