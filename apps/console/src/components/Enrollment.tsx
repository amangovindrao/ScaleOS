'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { Alert, Button, Input } from '@scaleos/ui';
import { api } from '@/lib/api';
import { useAction } from '@/lib/hooks';
import { createCredential, type Challenge, type CreationOptionsJson } from '@/lib/webauthn';
import { ErrorText } from './ui';

interface Progress {
  keysAdded: number;
  keysRequired: number;
}

const DEFAULT_LABELS = ['Primary key', 'Backup key'];

/** Registers the required keys one at a time with a one-time enrollment token. */
export function Enrollment({ token }: { token: string }) {
  const [progress, setProgress] = useState<Progress>({ keysAdded: 0, keysRequired: 2 });
  const [label, setLabel] = useState(DEFAULT_LABELS[0] as string);
  const [done, setDone] = useState(false);
  const { busy, error, run } = useAction();

  function submit(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      const challenge = await api<Challenge<CreationOptionsJson> & Progress>(
        '/auth/enrollment/options',
        { method: 'POST', body: { token }, anonymous: true },
      );
      setProgress(challenge);
      const response = await createCredential(challenge.options);
      const result = await api<Progress & { complete: boolean }>('/auth/enrollment/verify', {
        method: 'POST',
        body: { token, challengeId: challenge.challengeId, label, response },
        anonymous: true,
      });
      setProgress(result);
      setDone(result.complete);
      setLabel(DEFAULT_LABELS[result.keysAdded] ?? '');
    });
  }

  if (done) {
    return (
      <div className="space-y-4">
        <Alert variant="success" title="Both security keys are registered">
          Store the backup key somewhere safe and separate from your primary key.
        </Alert>
        <Link
          href="/login"
          className="flex h-11 items-center justify-center rounded-md bg-primary font-semibold text-primary-text hover:bg-primary-hover"
        >
          Go to sign in
        </Link>
      </div>
    );
  }

  return (
    <form className="space-y-4" onSubmit={submit}>
      <p className="text-sm font-semibold" aria-live="polite">
        Key {progress.keysAdded + 1} of {progress.keysRequired}
      </p>
      {progress.keysAdded > 0 ? (
        <Alert variant="success">
          First key registered. Unplug it and insert a different key as your backup.
        </Alert>
      ) : null}
      <Input
        label="Key name"
        required
        maxLength={80}
        value={label}
        onChange={(event) => setLabel(event.target.value)}
      />
      <ErrorText message={error} />
      <Button type="submit" size="lg" className="w-full" loading={busy}>
        {busy ? 'Waiting for your key' : 'Register security key'}
      </Button>
    </form>
  );
}
