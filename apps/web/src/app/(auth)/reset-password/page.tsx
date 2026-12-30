'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useMemo, useState, type FormEvent } from 'react';
import { Alert, Button, Input } from '@scaleos/ui';
import { api, describeError } from '@/lib/api';

function ResetForm() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const problems = useMemo(() => {
    const list: string[] = [];
    if (password.length < 10) list.push('at least 10 characters');
    if (!/[A-Z]/.test(password)) list.push('an uppercase letter');
    if (!/[a-z]/.test(password)) list.push('a lowercase letter');
    if (!/[0-9]/.test(password)) list.push('a number');
    return list;
  }, [password]);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (problems.length > 0) {
      setError(`Password needs ${problems.join(', ')}.`);
      return;
    }
    if (password !== confirm) {
      setError('The two passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      await api('/auth/reset-password', { method: 'POST', body: { token, password } });
      setDone(true);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  };

  if (!token) {
    return (
      <>
        <h1 className="text-2xl font-semibold tracking-tight">Reset link missing</h1>
        <div className="mt-4">
          <Alert variant="warning">
            This page needs a valid reset token. Request a new link to continue.
          </Alert>
        </div>
        <Link
          href="/forgot-password"
          className="mt-6 inline-block text-sm font-medium text-primary underline-offset-2 hover:underline"
        >
          Request a reset link
        </Link>
      </>
    );
  }

  if (done) {
    return (
      <>
        <h1 className="text-2xl font-semibold tracking-tight">Password updated</h1>
        <div className="mt-4">
          <Alert variant="success">
            Your password has been reset and existing sessions were revoked. Sign in with the new
            password.
          </Alert>
        </div>
        <Link
          href="/login"
          className="mt-6 inline-block text-sm font-medium text-primary underline-offset-2 hover:underline"
        >
          Go to sign in
        </Link>
      </>
    );
  }

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Choose a new password</h1>
      <p className="mt-1 text-sm text-text-muted">
        Reset links work once and expire automatically.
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
          label="New password"
          type="password"
          autoComplete="new-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          hint="At least 10 characters with upper and lower case letters and a number."
        />
        <Input
          label="Confirm new password"
          type="password"
          autoComplete="new-password"
          required
          value={confirm}
          onChange={(event) => setConfirm(event.target.value)}
        />
        <Button type="submit" loading={busy} className="w-full">
          Update password
        </Button>
      </form>
    </>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<p className="text-sm text-text-muted">Loading…</p>}>
      <ResetForm />
    </Suspense>
  );
}
