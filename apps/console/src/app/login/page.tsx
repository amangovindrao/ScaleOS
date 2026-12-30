'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button, Input } from '@scaleos/ui';
import { AuthCard, ErrorText } from '@/components/ui';
import { api, setCsrfToken } from '@/lib/api';
import { useAction } from '@/lib/hooks';
import type { Session } from '@/lib/types';
import { getAssertion, type Challenge, type RequestOptionsJson } from '@/lib/webauthn';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('owner@scaleos.local');
  const [keyCode, setKeyCode] = useState('');
  const { busy, error, run } = useAction();

  async function submit(event: FormEvent) {
    event.preventDefault();
    const ok = await run(async () => {
      const session = await api<Session>('/auth/login/key', {
        method: 'POST',
        body: { email, keyCode },
        anonymous: true,
      });
      setCsrfToken(session.csrfToken);
    });
    if (ok) router.replace('/features');
  }

  async function hardwareKey() {
    const ok = await run(async () => {
      const challenge = await api<Challenge<RequestOptionsJson>>('/auth/login/options', {
        method: 'POST',
        body: { email },
        anonymous: true,
      });
      const response = await getAssertion(challenge.options);
      const session = await api<Session>('/auth/login/verify', {
        method: 'POST',
        body: { challengeId: challenge.challengeId, response },
        anonymous: true,
      });
      setCsrfToken(session.csrfToken);
    });
    if (ok) router.replace('/features');
  }

  return (
    <AuthCard title="Sign in" description="Use your email and one of your two security keys.">
      <form className="space-y-4" onSubmit={(event) => void submit(event)}>
        <Input
          label="Email"
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
        <Input
          label="Security key"
          type="password"
          autoComplete="current-password"
          required
          value={keyCode}
          onChange={(event) => setKeyCode(event.target.value)}
        />
        <ErrorText message={error} />
        <Button type="submit" size="lg" className="w-full" loading={busy}>
          Sign in
        </Button>
      </form>
      <Button
        type="button"
        variant="secondary"
        className="w-full"
        disabled={busy || !email}
        onClick={() => void hardwareKey()}
      >
        Continue with hardware key
      </Button>
      <p className="text-center text-sm">
        <Link href="/recover" className="font-semibold text-primary hover:underline">
          Lost your keys? Use a recovery code
        </Link>
      </p>
    </AuthCard>
  );
}
