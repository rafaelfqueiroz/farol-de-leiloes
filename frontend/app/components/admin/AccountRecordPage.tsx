'use client';

import ArrowBackOutlined from '@mui/icons-material/ArrowBackOutlined';
import BlockOutlined from '@mui/icons-material/BlockOutlined';
import DeleteForeverOutlined from '@mui/icons-material/DeleteForeverOutlined';
import CheckCircleOutlined from '@mui/icons-material/CheckCircleOutlined';
import LockOutlined from '@mui/icons-material/LockOutlined';
import UndoOutlined from '@mui/icons-material/UndoOutlined';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import Skeleton from '@mui/material/Skeleton';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { visuallyHidden } from '@mui/utils';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import BusyButton from '@/app/components/patterns/BusyButton';
import DateText from '@/app/components/patterns/DateText';
import InlineAlert from '@/app/components/patterns/InlineAlert';
import KeyFactsGrid from '@/app/components/patterns/KeyFactsGrid';
import PageHeader from '@/app/components/patterns/PageHeader';
import PageShell from '@/app/components/patterns/PageShell';
import Toast from '@/app/components/patterns/Toast';
import type { PlansResponse } from '@/app/components/plans/plans-api';
import { useApiResource } from '@/app/components/plans/use-api-resource';
import { useAuth } from '@/app/contexts/AuthContext';
import { ApiError, useApiErrorMessage } from '@/lib/api-error';
import { formatDate, toUtcInstant } from '@/lib/dates';
import { formatPhone } from '@/lib/phone';
import AccountHistory from './AccountHistory';
import AccountStatusBadge from './AccountStatusBadge';
import {
  ACCOUNTS_API,
  accountRecordSchema,
  closureByAdmin,
  ERASURE_DAYS,
  PERSONAS,
  SUBSCRIPTION_STATUSES,
  type AccountRecord,
} from './accounts-api';
import CloseAccountDialog, { type Reread } from './CloseAccountDialog';
import StatusChangeDialog, { type StatusChange } from './StatusChangeDialog';

/** The way back to a list from one of its records. */
export function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <Box>
      <Button
        component={Link}
        href={href}
        variant="text"
        startIcon={<ArrowBackOutlined />}
        sx={{ ml: -1 }}
      >
        {label}
      </Button>
    </Box>
  );
}

/** BR-009-13: "Profissional · Assinatura ativa"; the plan's code when the catalogue has no name. */
function PlanFact({ plan }: { plan: NonNullable<AccountRecord['plan']> }) {
  const t = useTranslations('adminAccounts.record');
  const catalogue = useApiResource<PlansResponse>('/api/plans');
  const name =
    catalogue.state.name === 'ready'
      ? catalogue.state.data.items?.find((item) => item.code === plan.code)?.name
      : undefined;
  const status = SUBSCRIPTION_STATUSES.find((value) => value === plan.status);
  return t('planValue', {
    name: name ?? plan.code,
    status: status ? t(`subscription.${status}`) : plan.status,
  });
}

function useFacts() {
  const t = useTranslations('adminAccounts.record');
  const tCommon = useTranslations('common');

  return (account: AccountRecord) => {
    const missing = tCommon('notInformed');
    const none = t('none');
    const list = (values: readonly string[], empty = none) =>
      values.length > 0 ? values.join(', ') : empty;
    const persona = (value: string) => {
      const known = PERSONAS.find((candidate) => candidate === value);
      return known ? t(`personas.${known}`) : value;
    };

    return [
      { id: 'name', label: t('name'), value: account.name ?? missing },
      { id: 'email', label: t('email'), value: account.email ?? missing },
      { id: 'phone', label: t('phone'), value: formatPhone(account.phone) || missing },
      {
        id: 'createdAt',
        label: t('createdAt'),
        value: <DateText value={account.createdAt} withTime />,
      },
      {
        id: 'signIn',
        label: t('signInMethods'),
        value: list(account.signInMethods.map((method) => t(`methods.${method}`))),
      },
      {
        id: 'confirmed',
        label: t('emailConfirmed'),
        value: account.emailConfirmed ? (
          <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
            <CheckCircleOutlined aria-hidden fontSize="small" />
            {tCommon('yes')}
          </Box>
        ) : (
          tCommon('no')
        ),
      },
      {
        id: 'status',
        label: t('status'),
        value: <AccountStatusBadge status={account.status} />,
      },
      { id: 'personas', label: t('personasLabel'), value: list(account.personas.map(persona)) },
      { id: 'offices', label: t('offices'), value: list(account.offices.map((o) => o.name)) },
      {
        id: 'plan',
        label: t('plan'),
        value: account.plan ? <PlanFact plan={account.plan} /> : t('noPlan'),
      },
    ];
  };
}

/**
 * How long a read made after a failed closure is waited for: the dialog cannot be left meanwhile,
 * and the API that just failed may not answer at all.
 */
const REREAD_LIMIT_MS = 10_000;

function Record({
  account,
  reload,
  reread,
  readAfresh,
}: {
  account: AccountRecord;
  reload: () => void;
  /** Reads the record again, leaving the screen as it is if that fails. */
  reread: () => Promise<Reread>;
  /** Reads the record again; a failure shows the page's load error. */
  readAfresh: () => Promise<unknown>;
}) {
  const t = useTranslations('adminAccounts.record');
  const tCommon = useTranslations('common');
  const tAccounts = useTranslations('adminAccounts');
  const { user } = useAuth();
  const facts = useFacts();
  const [change, setChange] = useState<StatusChange | null>(null);
  const [closing, setClosing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const focusTop = useRef(false);
  // what is on screen may be out of date after a failed closure: read it again on "Cancelar"
  const unsettled = useRef(false);
  // meanwhile no dialog opens: a read that fails replaces the page, and would take it along
  const [checking, setChecking] = useState(false);
  const statusBeforeCheck = useRef<AccountRecord['status'] | null>(null);

  // DS-21: after the closure the dialog's opener is gone, so focus goes to the top of the record.
  // Here, once the dialog has closed: while it is open it takes focus back.
  useEffect(() => {
    if (closing || !focusTop.current) return;
    focusTop.current = false;
    top.current?.focus();
  }, [closing]);

  // DS-21: a status read on "Cancelar" may take away the button that has focus
  useEffect(() => {
    const before = statusBeforeCheck.current;
    if (checking || before === null) return;
    statusBeforeCheck.current = null;
    if (account.status !== before) top.current?.focus();
  }, [checking, account.status]);

  const own = user?._id === account.id;
  const name = account.name ?? tCommon('notInformed');

  const done = (made: StatusChange) => {
    setChange(null);
    setToast(tAccounts(`${made}.done`));
    // the button that opened the dialog is replaced with the status
    top.current?.focus();
    reload();
  };

  const showClosed = () => {
    focusTop.current = true;
    setClosing(false);
    setToast(tAccounts('close.done'));
  };

  const closed = () => {
    showClosed();
    reload();
  };

  // BR-009-22: the answer to a closure can be lost after the account was closed, so a failure ends
  // as a success whenever the record says closed.
  const closeFailed = async (outcomeUnknown: boolean) => {
    const found = await reread();
    // a closure can still land after a read that did not see it
    unsettled.current = outcomeUnknown || found === 'unread';
    if (found === 'closed') showClosed();
    return found;
  };

  const closeDismissed = async () => {
    setClosing(false);
    if (!unsettled.current) return;
    unsettled.current = false;
    statusBeforeCheck.current = account.status;
    setChecking(true);
    await readAfresh();
    setChecking(false);
  };

  // BR-009-22: the closure entry of the history says an admin closed it; the data is erased by the
  // 30th day after it (BR-010-15).
  const closure = closureByAdmin(account.history);
  const erasedBy = closure
    ? formatDate(
        toUtcInstant(new Date(Date.parse(closure.at) + ERASURE_DAYS * 24 * 60 * 60 * 1000)),
      )
    : null;

  let actions;
  if (account.status === 'active') {
    actions = (
      <Stack spacing={0.75} sx={{ alignItems: { xs: 'stretch', md: 'flex-end' } }}>
        <Button
          variant="outlined"
          color="destructive"
          startIcon={<BlockOutlined />}
          disabled={own}
          aria-describedby={own ? 'own-why' : undefined}
          onClick={() => setChange('deactivate')}
        >
          {t('deactivate')}
        </Button>
        {own ? (
          <Typography id="own-why" variant="caption" sx={{ maxWidth: '34ch' }}>
            {t('ownReason')}
          </Typography>
        ) : null}
      </Stack>
    );
  } else if (account.status === 'deactivated') {
    actions = (
      // on a phone both are as wide as the page: `PageHeader` puts the actions in a row
      <Stack
        spacing={1.5}
        sx={{ width: { xs: '100%', md: 'auto' }, alignItems: { xs: 'stretch', md: 'flex-end' } }}
      >
        {/* DS-17: held while the record is read again: off, yet focus comes back to it */}
        <BusyButton
          variant="contained"
          startIcon={<UndoOutlined />}
          waiting={checking}
          busyLabel={t('reactivate')}
          onClick={() => setChange('reactivate')}
        >
          {t('reactivate')}
        </BusyButton>
        <BusyButton
          variant="outlined"
          color="destructive"
          startIcon={<DeleteForeverOutlined />}
          waiting={checking}
          busyLabel={t('close')}
          onClick={() => setClosing(true)}
        >
          {t('close')}
        </BusyButton>
      </Stack>
    );
  } else {
    actions = (
      <Typography variant="caption" sx={{ maxWidth: '36ch', color: 'text.secondary' }}>
        {t('closedReason')}
      </Typography>
    );
  }

  return (
    <>
      <Box ref={top} tabIndex={-1}>
        <PageHeader
          title={name}
          titleAdornment={<AccountStatusBadge status={account.status} />}
          summary={
            <Box component="span" sx={{ overflowWrap: 'anywhere' }}>
              {own ? t('ownSummary', { email: account.email ?? '' }) : account.email}
            </Box>
          }
          actions={actions}
        />
      </Box>
      {account.status === 'deactivated' ? (
        <InlineAlert severity="warning" icon={<BlockOutlined />} title={t('deactivated.title')}>
          {t('deactivated.text')}
        </InlineAlert>
      ) : null}
      {account.status === 'closed' ? (
        <InlineAlert
          severity="info"
          title={erasedBy ? t('closed.byAdmin.title') : t('closed.title')}
        >
          {erasedBy ? t('closed.byAdmin.text', { date: erasedBy }) : t('closed.text')}
        </InlineAlert>
      ) : null}
      <Card sx={{ p: 2, display: 'flex', gap: 1.5, borderColor: 'border.control' }}>
        <LockOutlined aria-hidden fontSize="small" sx={{ color: 'text.secondary' }} />
        <Typography variant="body2">
          {t.rich('privacy', { strong: (chunks) => <strong>{chunks}</strong> })}
        </Typography>
      </Card>
      <Card component="section" aria-labelledby="acc-h" sx={{ p: { xs: 2, sm: 3 } }}>
        <Stack spacing={2}>
          <Box>
            <Typography id="acc-h" variant="h3" component="h2">
              {t('dataTitle')}
            </Typography>
            <Typography variant="body2" sx={{ color: 'text.secondary' }}>
              {t('dataDescription')}
            </Typography>
          </Box>
          <KeyFactsGrid variant="ruled" facts={facts(account)} />
        </Stack>
      </Card>
      <AccountHistory entries={account.history} />
      {change ? (
        <StatusChangeDialog
          change={change}
          account={{ id: account.id, name, email: account.email }}
          onClose={() => setChange(null)}
          onDone={() => done(change)}
          onFailed={reload}
        />
      ) : null}
      {closing ? (
        <CloseAccountDialog
          account={{ id: account.id, name, email: account.email, plan: account.plan }}
          onClose={() => void closeDismissed()}
          onDone={closed}
          onFailed={closeFailed}
        />
      ) : null}
      <Toast message={toast} onClose={() => setToast(null)} />
    </>
  );
}

/**
 * SPEC-009 BR-009-13..BR-009-19, BR-009-21 (frames "Registro", approved on #9): the account record,
 * read only (the API logs each view, BR-009-14). Only the fields BR-009-13 lists; nothing the
 * account keeps in the product has a place here; the only actions are deactivating and
 * reactivating and, on the holder's request, closing a deactivated account (BR-009-22).
 */
export default function AccountRecordPage({ id }: { id: string }) {
  const t = useTranslations('adminAccounts.record');
  const tCommon = useTranslations('common');
  const apiErrorMessage = useApiErrorMessage();
  const { state, reload } = useApiResource<unknown>(ACCOUNTS_API.record(id));
  const parsed = state.name === 'ready' ? accountRecordSchema.safeParse(state.data) : null;
  const account = parsed?.success ? parsed.data : null;
  const notFound =
    state.name === 'error' && state.error instanceof ApiError && state.error.code === 'NOT_FOUND';
  const back = <BackLink href="/admin/accounts" label={t('back')} />;

  const reread = async (): Promise<Reread> => {
    const read = await reload({
      quiet: true,
      timeoutMs: REREAD_LIMIT_MS,
      accept: (data) => accountRecordSchema.safeParse(data).success,
    });
    if (read?.name !== 'ready') return 'unread';
    return accountRecordSchema.parse(read.data).status === 'closed' ? 'closed' : 'read';
  };

  let content;
  if (account) {
    content = (
      <Record
        account={account}
        reload={() => void reload({ quiet: true })}
        reread={reread}
        readAfresh={() => reload({ quiet: true, timeoutMs: REREAD_LIMIT_MS })}
      />
    );
  } else if (state.name === 'error' || parsed?.success === false) {
    content = (
      <>
        <PageHeader title={t('pageTitle')} />
        <InlineAlert
          severity="error"
          role="alert"
          title={notFound ? t('notFound.title') : t('failed.title')}
          action={
            notFound ? (
              <Button variant="outlined" component={Link} href="/admin/accounts">
                {t('back')}
              </Button>
            ) : (
              <Button variant="outlined" onClick={() => void reload()}>
                {tCommon('retryAgain')}
              </Button>
            )
          }
        >
          {notFound
            ? t('notFound.text')
            : apiErrorMessage(state.name === 'error' ? state.error : null)}
        </InlineAlert>
      </>
    );
  } else {
    content = (
      <>
        <PageHeader title={t('pageTitle')} />
        <Stack spacing={3} role="status">
          <Box component="span" sx={visuallyHidden}>
            {t('loading')}
          </Box>
          {[80, 320, 160].map((height) => (
            <Skeleton key={height} variant="rounded" height={height} aria-hidden />
          ))}
        </Stack>
      </>
    );
  }

  return (
    <PageShell width="app">
      {back}
      {content}
    </PageShell>
  );
}
