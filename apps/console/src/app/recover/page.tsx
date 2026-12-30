'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { Alert, Button, Input } from '@scaleos/ui';
import { Enrollment } from '@/components/Enrollment';
import { AuthCard, ErrorText } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useAction } from '@/lib/hooks';

interface Recovered {
  enrollmentToken: string;
  expiresAt: string;
  remainingCodes: number;
}

export default function RecoverPage() {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [recovered, setRecovered] = useState<Recovered | null>(null);
  const { busy, error, run } = useAction();

  function submit(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      setRecovered(
        await api<Recovered>('/auth/recover', {
          method: 'POST',
          body: { email, code },
          anonymous: true,
        }),
      );
      setCode('');
    });
  }

  if (recovered) {
    return (
      <AuthCard
        title="Register new security keys"
        description={`Finish before ${formatDateTime(recovered.expiresAt)}. Keep this page open.`}
      >
        <Alert variant={recovered.remainingCodes <= 3 ? 'warning' : 'info'}>
          {recovered.remainingCodes} recovery codes left.
        </Alert>
        <Enrollment token={recovered.enrollmentToken} />
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Recover access"
      description="Using a recovery code revokes every security key and session. You then register two new keys."
    >
      <form className="space-y-4" onSubmit={submit}>
        <Input
          label="Email"
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
        <Input
          label="Recovery code"
          autoComplete="off"
          spellCheck={false}
          placeholder="XXXX-XXXX-XXXX-XXXX"
          required
          minLength={8}
          maxLength={40}
          value={code}
          onChange={(event) => setCode(event.target.value)}
        />
        <ErrorText message={error} />
        <Button type="submit" variant="danger" size="lg" className="w-full" loading={busy}>
          Revoke keys and recover
        </Button>
      </form>
      <p className="text-center text-sm">
        <Link href="/login" className="font-semibold text-primary hover:underline">
          Back to sign in
        </Link>
      </p>
    </AuthCard>
  );
}
