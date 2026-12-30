'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState, type FormEvent } from 'react';
import { Alert, Button, Input } from '@scaleos/ui';
import { ApiClientError, describeError, api } from '@/lib/api';
import { signInWithPasskey } from '@/lib/webauthn';
import { useSession } from '@/components/SessionProvider';

interface MfaChallenge {
  mfaRequired: true;
  mfaToken: string;
  methods: Array<'totp' | 'recovery_code'>;
}

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { refresh } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  // Held in memory only; reloading the page starts sign-in again.
  const [challenge, setChallenge] = useState<MfaChallenge | null>(null);
  const [code, setCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);

  const next = searchParams.get('next');
  const safeNext = next && next.startsWith('/') && !next.startsWith('//') ? next : '/dashboard';

  const finish = async () => {
    const me = await refresh();
    if (!me) {
      setError('Sign in succeeded but the session could not be loaded. Try again.');
      return;
    }
    if (me.roleKeys.includes('intern') && !me.roleKeys.includes('org_owner')) {
      router.replace('/intern/home');
      return;
    }
    router.replace(safeNext);
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const result = await api<Partial<MfaChallenge> | null>('/auth/login', {
        method: 'POST',
        body: { email, password },
      });
      if (result?.mfaRequired && result.mfaToken) {
        setChallenge({
          mfaRequired: true,
          mfaToken: result.mfaToken,
          methods: result.methods ?? ['totp'],
        });
        setPassword('');
        setCode('');
        setUseRecovery(false);
        return;
      }
      await finish();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  };

  const onPasskey = async () => {
    setError(null);
    setPasskeyBusy(true);
    try {
      await signInWithPasskey();
      await finish();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setPasskeyBusy(false);
    }
  };

  const leaveChallenge = () => {
    setChallenge(null);
    setCode('');
  };

  const onVerify = async (event: FormEvent) => {
    event.preventDefault();
    if (!challenge) return;
    setError(null);
    setBusy(true);
    try {
      await api('/auth/mfa/verify', {
        method: 'POST',
        body: { mfaToken: challenge.mfaToken, code: code.trim() },
      });
      await finish();
    } catch (err) {
      setError(describeError(err));
      setCode('');
      if (
        err instanceof ApiClientError &&
        (err.status === 429 || err.fieldErrors().mfaToken !== undefined)
      ) {
        leaveChallenge();
      }
    } finally {
      setBusy(false);
    }
  };

  if (challenge) {
    return (
      <>
        <h1 className="text-2xl font-semibold tracking-tight">Two-step verification</h1>
        <p className="mt-1 text-sm text-text-muted">
          {useRecovery
            ? 'Enter one of the recovery codes you saved when you set this up.'
            : 'Enter the 6-digit code from your authenticator app.'}
        </p>
        {error ? (
          <div className="mt-4">
            <Alert variant="danger">{error}</Alert>
          </div>
        ) : null}
        <form
          key={useRecovery ? 'recovery' : 'totp'}
          onSubmit={(event) => {
            void onVerify(event);
          }}
          className="mt-6 space-y-4"
          noValidate
        >
          <Input
            label={useRecovery ? 'Recovery code' : 'Verification code'}
            inputMode={useRecovery ? 'text' : 'numeric'}
            autoComplete={useRecovery ? 'off' : 'one-time-code'}
            autoCapitalize="none"
            spellCheck={false}
            maxLength={useRecovery ? 40 : 7}
            placeholder={useRecovery ? 'xxxx-xxxx-xxxx-xxxx' : '123456'}
            required
            autoFocus
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
          <Button type="submit" loading={busy} className="w-full">
            Verify and sign in
          </Button>
        </form>
        <div className="mt-4 flex flex-col gap-2">
          {challenge.methods.includes('recovery_code') ? (
            <Button
              variant="ghost"
              className="w-full"
              onClick={() => {
                setUseRecovery((value) => !value);
                setCode('');
                setError(null);
              }}
            >
              {useRecovery ? 'Use your authenticator app' : 'Use a recovery code'}
            </Button>
          ) : null}
          <Button
            variant="ghost"
            className="w-full"
            onClick={() => {
              leaveChallenge();
              setError(null);
            }}
          >
            Back to sign in
          </Button>
        </div>
      </>
    );
  }

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Sign in to ScaleOs</h1>
      <p className="mt-1 text-sm text-text-muted">Use the email and password for your account.</p>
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
        <Input
          label="Password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <div className="flex items-center justify-between">
          <Link
            href="/forgot-password"
            className="text-sm font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            Forgot password?
          </Link>
        </div>
        <Button type="submit" loading={busy} className="w-full">
          Sign in
        </Button>
      </form>
      <Button
        variant="secondary"
        loading={passkeyBusy}
        disabled={busy}
        className="mt-3 w-full"
        onClick={() => void onPasskey()}
      >
        Sign in with a passkey
      </Button>
      <p className="mt-6 text-center text-sm text-text-muted">
        New to ScaleOs?{' '}
        <Link
          href="/register"
          className="font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
        >
          Create an account
        </Link>
      </p>
      <p className="mt-2 text-center text-sm text-text-muted">
        Intern?{' '}
        <Link href="/intern" className="font-medium text-primary underline-offset-2 hover:underline">
          Intern sign in
        </Link>
      </p>
    </>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<p className="text-sm text-text-muted">Loading…</p>}>
      <LoginForm />
    </Suspense>
  );
}
