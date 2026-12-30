'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { Alert, Button, Input } from '@scaleos/ui';
import { api, describeError } from '@/lib/api';

interface ForgotResponse {
  message: string;
  emailDelivery: {
    delivered: boolean;
    status: 'sent' | 'not_configured' | 'failed';
    message: string;
  };
  devResetUrl?: string;
}

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [result, setResult] = useState<ForgotResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      setResult(
        await api<ForgotResponse>('/auth/forgot-password', { method: 'POST', body: { email } }),
      );
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    return (
      <>
        <h1 className="text-2xl font-semibold tracking-tight">Check your email</h1>
        <div className="mt-4 space-y-3">
          {result.emailDelivery.status === 'sent' ? (
            <Alert variant="success">{result.message}</Alert>
          ) : (
            <Alert variant="warning">
              <span className="block font-medium">
                Email delivery is not configured on this server.
              </span>
              <span className="mt-1 block">{result.emailDelivery.message}</span>
            </Alert>
          )}
          {result.devResetUrl ? (
            <div className="rounded-md border border-border bg-surface-subtle p-3 text-sm">
              <p className="font-medium text-text">Development reset link</p>
              <p className="mt-1 break-all text-text-muted">
                <Link
                  href={result.devResetUrl.replace(/^https?:\/\/[^/]+/, '')}
                  className="text-primary underline"
                >
                  Open the single-use reset link
                </Link>
              </p>
              <p className="mt-1 text-xs text-text-subtle">
                Shown only because email delivery is unavailable and development token return is
                enabled.
              </p>
            </div>
          ) : null}
        </div>
        <Link
          href="/login"
          className="mt-6 inline-block text-sm font-medium text-primary underline-offset-2 hover:underline"
        >
          Back to sign in
        </Link>
      </>
    );
  }

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Reset your password</h1>
      <p className="mt-1 text-sm text-text-muted">
        We will send a single-use reset link that expires automatically.
      </p>
      {error ? (
        <div className="mt-4">
          <Alert variant="danger">{error}</Alert>
        </div>
      ) : null}
      <form
        onSubmit={(event) => {
          void onSubmit(event);
        }}
        className="mt-6 space-y-4"
        noValidate
      >
        <Input
          label="Email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="you@agency.com"
        />
        <Button type="submit" loading={busy} className="w-full">
          Send reset link
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-text-muted">
        Remembered it?{' '}
        <Link href="/login" className="font-medium text-primary underline-offset-2 hover:underline">
          Sign in
        </Link>
      </p>
    </>
  );
}
