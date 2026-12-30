'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Alert, Button, Input } from '@scaleos/ui';
import { api, describeError } from '@/lib/api';
import { useSession } from '@/components/SessionProvider';

export default function InternLoginPage() {
  const router = useRouter();
  const { refresh } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/auth/login', { method: 'POST', body: { email, password } });
      const me = await refresh();
      if (!me?.roleKeys.includes('intern')) {
        setError('This login is for interns. Agency owners should use the main sign-in page.');
        return;
      }
      router.replace('/intern/home');
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="w-full max-w-md rounded-xl border border-border bg-surface p-6 shadow-e2">
        <h1 className="font-display text-2xl font-bold">Intern sign in</h1>
        <p className="mt-1 text-sm text-text-muted">
          Use the email and password given by your agency owner. Interns cannot create an account here.
        </p>
        {error ? (
          <div className="mt-4">
            <Alert variant="danger">{error}</Alert>
          </div>
        ) : null}
        <form className="mt-5 space-y-4" onSubmit={(event) => void onSubmit(event)}>
          <Input label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <Input
            label="Password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          <Button type="submit" loading={busy} className="w-full">
            Sign in
          </Button>
        </form>
        <p className="mt-4 text-center text-sm text-text-muted">
          Agency owner? <Link href="/login" className="font-semibold text-primary">Main sign in</Link>
        </p>
      </div>
    </div>
  );
}
