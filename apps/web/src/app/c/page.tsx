'use client';

import { useEffect, useState } from 'react';
import { Alert, Button } from '@scaleos/ui';
import {
  CheckField,
  Facts,
  Panel,
  Prose,
  TextAreaField,
  TextField,
  Totals,
  useForm,
} from '@/components/flow/kit';
import { EmptyState, ErrorState, Money, PageHeader, Skeleton, StatusBadge } from '@/components/ui';
import { ApiClientError, describeError } from '@/lib/api';
import type { PublicLinkView } from '@/lib/flow-types';
import { formatDay } from '@/lib/format';
import { loadPublicLink, publicLink, tokenFromHash } from '@/lib/public-link';

function InvalidLink() {
  return (
    <main className="mx-auto max-w-lg space-y-6 px-4 py-16">
      <PageHeader title="This link isn’t valid" />
      <EmptyState
        icon="info"
        title="Ask the sender for a new link"
        description="It may have expired, been replaced, or been turned off."
      />
    </main>
  );
}

function DocumentView({ view }: { view: PublicLinkView }) {
  const doc = view.document;
  return (
    <div className="space-y-6">
      <PageHeader
        title={doc.title}
        meta={<StatusBadge status={view.state === 'open' ? 'sent' : view.state} />}
        description={`${doc.heading} ${doc.number} · Version ${doc.version}`}
      />
      <Panel title="Document">
        <Facts
          items={[['From', doc.from], ['To', doc.to], ['Date', formatDay(doc.date)], ...doc.facts]}
        />
      </Panel>
      {doc.sections.map((section) => (
        <Panel key={section.heading} title={section.heading}>
          <Prose>{section.body}</Prose>
        </Panel>
      ))}
      {doc.lines.length > 0 ? (
        <Panel title="Items">
          <ul aria-label="Line items" className="divide-y divide-border">
            {doc.lines.map((line, index) => (
              <li
                key={`${line.description}-${index}`}
                className="flex flex-col gap-1 py-3 first:pt-0 sm:flex-row sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="break-words text-sm font-semibold text-text">{line.description}</p>
                  <p className="text-xs text-text-muted">
                    {line.quantity} × <Money amount={line.unitPrice} currency={doc.currency} />
                    {line.tax ? ` · ${line.tax}` : ''}
                  </p>
                </div>
                <Money
                  amount={line.total}
                  currency={doc.currency}
                  className="text-sm font-semibold"
                />
              </li>
            ))}
          </ul>
          <div className="mt-4">
            <Totals
              rows={doc.totals.map(([label, value], index) => [
                label,
                <Money key={label} amount={value} currency={doc.currency} />,
                index === doc.totals.length - 1,
              ])}
            />
          </div>
        </Panel>
      ) : doc.totals.length > 0 ? (
        <Panel title="Total">
          <Totals
            rows={doc.totals.map(([label, value], index) => [
              label,
              <Money key={label} amount={value} currency={doc.currency} />,
              index === doc.totals.length - 1,
            ])}
          />
        </Panel>
      ) : null}
    </div>
  );
}

function SignForm({
  token,
  view,
  onDone,
}: {
  token: string;
  view: PublicLinkView;
  onDone: () => void;
}) {
  const [otpSent, setOtpSent] = useState(false);
  const [devOtp, setDevOtp] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState(view.recipient);
  const [consent, setConsent] = useState(false);
  const form = useForm({ signerName: '', otp: '', reason: '' });
  const request = form.submit(
    () => ({}),
    async () => {
      const result = await publicLink<{ sentTo: string; devOtp?: string }>(token, 'otp');
      setOtpSent(true);
      setSentTo(result.sentTo);
      setDevOtp(result.devOtp ?? null);
    },
  );
  const sign = form.submit(
    () => {
      const errors: Record<string, string> = {};
      if (form.values.signerName.trim().length < 2) errors.signerName = 'Enter your full name.';
      if (!/^\d{6}$/.test(form.values.otp.trim())) errors.otp = 'Enter the 6-digit code.';
      if (!consent) errors.consent = 'Confirm that you agree.';
      return errors;
    },
    async () => {
      await publicLink(token, 'sign', {
        signerName: form.values.signerName.trim(),
        otp: form.values.otp.trim(),
        documentHash: view.documentHash,
        consent: true,
      });
      onDone();
    },
  );
  const decline = form.submit(
    () => ({}),
    async () => {
      await publicLink(token, 'decline', { reason: form.values.reason.trim() || null });
      onDone();
    },
  );
  return (
    <div className="space-y-6">
      <Panel title="Sign">
        <p className="text-sm text-text-muted">
          We’ll email a code to {sentTo}. Type your name to sign.
        </p>
        {!otpSent ? (
          <form onSubmit={request} className="space-y-3">
            {form.formError ? <Alert variant="danger">{form.formError}</Alert> : null}
            <Button type="submit" loading={form.busy}>
              Email me a code
            </Button>
          </form>
        ) : (
          <form onSubmit={sign} noValidate className="space-y-4">
            {devOtp ? (
              <Alert variant="info" title="Development code">
                {devOtp}
              </Alert>
            ) : null}
            <TextField
              label="Your full name"
              required
              maxLength={160}
              autoComplete="name"
              {...form.bind('signerName')}
            />
            <TextField
              label="6-digit code"
              required
              inputMode="numeric"
              maxLength={6}
              {...form.bind('otp')}
            />
            <CheckField
              label="I have read this document and agree to it."
              checked={consent}
              error={form.errors.consent}
              onChange={(event) => setConsent(event.target.checked)}
            />
            {form.formError ? <Alert variant="danger">{form.formError}</Alert> : null}
            <Button type="submit" loading={form.busy}>
              Sign
            </Button>
          </form>
        )}
      </Panel>
      <Panel title="Decline">
        <form onSubmit={decline} className="space-y-4">
          <TextAreaField label="Reason (optional)" maxLength={1000} {...form.bind('reason')} />
          <Button type="submit" variant="secondary" loading={form.busy}>
            Decline
          </Button>
        </form>
      </Panel>
    </div>
  );
}

function PayPanel({
  token,
  view,
  onPaid,
}: {
  token: string;
  view: PublicLinkView;
  onPaid: () => void;
}) {
  const payment = view.payment;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!payment) return null;
  return (
    <Panel title={payment.label}>
      <p className="text-lg font-semibold text-text">
        <Money amount={payment.amount} currency={payment.currency} />
        {payment.paid ? ' · Paid' : ''}
      </p>
      {payment.testMode ? (
        <p className="text-sm text-text-muted">Online payment is in test mode.</p>
      ) : null}
      {payment.instructions ? <Prose>{payment.instructions}</Prose> : null}
      {error ? <Alert variant="danger">{error}</Alert> : null}
      {!payment.paid && payment.online ? (
        <Button
          loading={busy}
          onClick={() => {
            setBusy(true);
            setError(null);
            publicLink<{ checkoutUrl: string }>(token, 'pay')
              .then((result) => {
                window.location.assign(result.checkoutUrl);
              })
              .catch((err: unknown) => {
                setError(describeError(err));
                setBusy(false);
              });
          }}
        >
          Pay online
        </Button>
      ) : null}
      {payment.paid ? (
        <Button variant="secondary" onClick={onPaid}>
          Refresh
        </Button>
      ) : null}
    </Panel>
  );
}

export default function ClientLinkPage() {
  const [token, setToken] = useState<string | null>(null);
  const [view, setView] = useState<PublicLinkView | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);

  const load = (value: string) => {
    setLoading(true);
    setError(null);
    loadPublicLink(value)
      .then((next) => {
        setView(next);
        setLoading(false);
      })
      .catch((err: unknown) => {
        setError(err);
        setView(null);
        setLoading(false);
      });
  };

  useEffect(() => {
    const handle = setTimeout(() => {
      const next = tokenFromHash(window.location.hash);
      setToken(next);
      if (!next) {
        setLoading(false);
        return;
      }
      load(next);
    }, 0);
    return () => clearTimeout(handle);
  }, []);

  if (!token && !loading) return <InvalidLink />;
  if (loading) {
    return (
      <main className="mx-auto max-w-3xl space-y-4 px-4 py-10" role="status" aria-label="Loading">
        <Skeleton className="h-10 w-64 max-w-full" />
        <Skeleton className="h-64 w-full" />
      </main>
    );
  }
  if (error) {
    const missing =
      error instanceof ApiClientError && (error.status === 404 || error.status === 400);
    return missing ? (
      <InvalidLink />
    ) : (
      <main className="mx-auto max-w-lg px-4 py-16">
        <ErrorState
          title="We couldn’t open this document"
          error={error}
          onRetry={() => token && load(token)}
          headingLevel={1}
        />
      </main>
    );
  }
  if (!view || !token) return <InvalidLink />;

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-4 py-8 sm:py-12">
      <DocumentView view={view} />
      {view.signature ? (
        <Panel title="Signed">
          <Facts
            items={[
              ['Signed by', view.signature.signerName],
              ['Signed at', formatDay(view.signature.signedAt)],
            ]}
          />
        </Panel>
      ) : null}
      {view.state === 'open' && view.scope !== 'invoice' ? (
        <SignForm token={token} view={view} onDone={() => load(token)} />
      ) : null}
      {view.state === 'declined' ? (
        <Alert variant="warning" title="Declined">
          This document was declined.
        </Alert>
      ) : null}
      <PayPanel token={token} view={view} onPaid={() => load(token)} />
    </main>
  );
}
