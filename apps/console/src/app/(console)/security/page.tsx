'use client';

import { useState } from 'react';
import { Alert, Badge, Button, Input } from '@scaleos/ui';
import { Dialog, LoadError, Loading, PageHeader, Row, Section } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useAction, useResource } from '@/lib/hooks';
import type { OwnerSession, SecurityKey } from '@/lib/types';
import { createCredential, type Challenge, type CreationOptionsJson } from '@/lib/webauthn';

type Pending =
  { type: 'add' } | { type: 'revoke'; key: SecurityKey } | { type: 'codes' } | { type: 'sessions' };

const COPY = {
  add: { title: 'Add a security key', confirm: 'Register key' },
  revoke: { title: 'Revoke this security key?', confirm: 'Revoke key' },
  codes: { title: 'Replace your recovery codes?', confirm: 'Generate new codes' },
  sessions: { title: 'Sign out other sessions?', confirm: 'Sign out others' },
};

function PendingDialog({
  pending,
  onClose,
  onDone,
}: {
  pending: Pending;
  onClose: () => void;
  onDone: (codes?: string[]) => void;
}) {
  const [label, setLabel] = useState('');
  const { busy, error, run } = useAction();

  async function confirm() {
    let codes: string[] | undefined;
    const ok = await run(async () => {
      if (pending.type === 'add') {
        const challenge = await api<Challenge<CreationOptionsJson>>('/security/keys/options', {
          method: 'POST',
        });
        const response = await createCredential(challenge.options);
        await api('/security/keys/verify', {
          method: 'POST',
          body: { challengeId: challenge.challengeId, label, response },
        });
      } else if (pending.type === 'revoke') {
        await api(`/security/keys/${pending.key.id}`, { method: 'DELETE' });
      } else if (pending.type === 'codes') {
        const result = await api<{ recoveryCodes: string[] }>(
          '/security/recovery-codes/regenerate',
          { method: 'POST' },
        );
        codes = result.recoveryCodes;
      } else {
        await api('/security/sessions/revoke-others', { method: 'POST' });
      }
    });
    if (ok) onDone(codes);
  }

  return (
    <Dialog
      title={COPY[pending.type].title}
      confirmLabel={COPY[pending.type].confirm}
      danger={pending.type !== 'add'}
      busy={busy}
      error={error}
      onConfirm={() => void confirm()}
      onClose={onClose}
    >
      {pending.type === 'add' ? (
        <>
          <p className="text-text-muted">
            You may be asked to confirm with an existing key first. Then switch to the new key.
          </p>
          <Input
            label="Key name"
            required
            maxLength={80}
            value={label}
            onChange={(event) => setLabel(event.target.value)}
          />
        </>
      ) : null}
      {pending.type === 'revoke' ? (
        <p className="text-text-muted">
          “{pending.key.label}” will stop working, and every other session will be signed out.
        </p>
      ) : null}
      {pending.type === 'codes' ? (
        <p className="text-text-muted">All of your current recovery codes will stop working.</p>
      ) : null}
      {pending.type === 'sessions' ? (
        <p className="text-text-muted">Only this session stays signed in.</p>
      ) : null}
    </Dialog>
  );
}

export default function SecurityPage() {
  const keys = useResource<{ items: SecurityKey[]; required: number; max: number }>(
    '/security/keys',
  );
  const codes = useResource<{ remaining: number; total: number }>('/security/recovery-codes');
  const sessions = useResource<{ items: OwnerSession[] }>('/security/sessions');
  const [pending, setPending] = useState<Pending | null>(null);
  const [newCodes, setNewCodes] = useState<string[] | null>(null);

  const active = keys.data?.items.filter((key) => !key.revokedAt).length ?? 0;

  return (
    <>
      <PageHeader
        title="Security keys"
        description="Manage the keys, recovery codes and sessions that can reach this console."
        actions={
          keys.data ? (
            <Button disabled={active >= keys.data.max} onClick={() => setPending({ type: 'add' })}>
              Add key
            </Button>
          ) : null
        }
      />
      {keys.loading ? <Loading /> : null}
      {keys.error ? <LoadError message={keys.error} onRetry={keys.reload} /> : null}
      {keys.data ? (
        <Section
          title="Registered keys"
          description={`At least ${keys.data.required} keys must stay active. Add a replacement before revoking one.`}
        >
          {keys.data.items.map((key) => (
            <Row
              key={key.id}
              title={key.label}
              detail={`Added ${formatDateTime(key.createdAt)} · Last used ${formatDateTime(key.lastUsedAt)}`}
            >
              {key.revokedAt ? (
                <Badge>Revoked {formatDateTime(key.revokedAt)}</Badge>
              ) : (
                <>
                  <Badge variant="success">Active</Badge>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={active <= (keys.data?.required ?? 2)}
                    aria-label={`Revoke ${key.label}`}
                    onClick={() => setPending({ type: 'revoke', key })}
                  >
                    Revoke
                  </Button>
                </>
              )}
            </Row>
          ))}
        </Section>
      ) : null}

      {codes.error ? <LoadError message={codes.error} onRetry={codes.reload} /> : null}
      {codes.data ? (
        <Section title="Recovery codes" flush={false}>
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p>
                <span className="font-semibold">{codes.data.remaining}</span> of {codes.data.total}{' '}
                unused
              </p>
              <Button variant="secondary" size="sm" onClick={() => setPending({ type: 'codes' })}>
                Generate new codes
              </Button>
            </div>
            {newCodes ? (
              <Alert variant="warning" title="Save these codes now. They are shown only once.">
                <ul className="my-3 grid gap-1 font-mono text-text sm:grid-cols-2">
                  {newCodes.map((code) => (
                    <li key={code}>{code}</li>
                  ))}
                </ul>
                <Button variant="secondary" size="sm" onClick={() => setNewCodes(null)}>
                  I have saved them
                </Button>
              </Alert>
            ) : null}
          </div>
        </Section>
      ) : null}

      {sessions.error ? <LoadError message={sessions.error} onRetry={sessions.reload} /> : null}
      {sessions.data ? (
        <Section title="Active sessions">
          {sessions.data.items.map((session) => (
            <Row
              key={session.id}
              title={session.ipAddress ?? 'Unknown address'}
              detail={`${session.userAgent ?? 'Unknown browser'} · Signed in ${formatDateTime(session.createdAt)}`}
            >
              {session.current ? <Badge variant="primary">This session</Badge> : null}
            </Row>
          ))}
          {sessions.data.items.length > 1 ? (
            <li className="px-5 py-3">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setPending({ type: 'sessions' })}
              >
                Sign out other sessions
              </Button>
            </li>
          ) : null}
        </Section>
      ) : null}

      {pending ? (
        <PendingDialog
          pending={pending}
          onClose={() => setPending(null)}
          onDone={(generated) => {
            setPending(null);
            if (generated) setNewCodes(generated);
            keys.reload();
            codes.reload();
            sessions.reload();
          }}
        />
      ) : null}
    </>
  );
}
