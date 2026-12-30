'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, Badge, Button, Card, Input } from '@scaleos/ui';
import { api, describeError } from '@/lib/api';
import { passkeysSupported, registerPasskey } from '@/lib/webauthn';

interface MfaStatus {
  enabled: boolean;
  enabledAt: string | null;
  recoveryCodesRemaining: number;
  available: boolean;
}

interface Passkey {
  id: string;
  name: string;
  synced: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

type Action =
  | { kind: 'enroll' }
  | { kind: 'disable' }
  | { kind: 'regenerate' }
  | { kind: 'add-passkey' }
  | { kind: 'remove-passkey'; passkey: Passkey };

const EMPTY_FORM = { password: '', code: '', name: '' };

const SUBMIT_LABELS: Record<Action['kind'], string> = {
  enroll: 'Continue',
  disable: 'Confirm turn off',
  regenerate: 'Create new codes',
  'add-passkey': 'Create passkey',
  'remove-passkey': 'Remove passkey',
};

function formatDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value));
}

async function fetchSettings() {
  const [status, passkeys] = await Promise.all([
    api<MfaStatus>('/auth/mfa'),
    api<{ items: Passkey[] }>('/auth/passkeys'),
  ]);
  return { status, passkeys: passkeys.items ?? [] };
}

/** Two-step verification and passkeys for the signed-in user. Secrets stay in memory only. */
export function MfaSettings({ onSessionsChanged }: { onSessionsChanged?: () => void }) {
  const [status, setStatus] = useState<MfaStatus | null>(null);
  const [passkeys, setPasskeys] = useState<Passkey[]>([]);
  const [supported, setSupported] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(
    () =>
      fetchSettings().then(
        (data) => {
          setStatus(data.status);
          setPasskeys(data.passkeys);
          setSupported(passkeysSupported());
          setLoadError(null);
        },
        (err: unknown) => setLoadError(describeError(err)),
      ),
    [],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const open = (next: Action | null) => {
    setAction(next);
    setSetup(null);
    setForm(EMPTY_FORM);
    setError(null);
    setNotice(null);
  };

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(describeError(err));
      // A code may already have been spent (for example when a passkey prompt is cancelled).
      setForm((prev) => ({ ...prev, code: '' }));
    } finally {
      setBusy(false);
    }
  };

  const done = async (message: string) => {
    open(null);
    setNotice(message);
    await load();
  };

  const needsCode =
    action?.kind === 'disable' ||
    action?.kind === 'regenerate' ||
    (action?.kind === 'add-passkey' && Boolean(status?.enabled));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!action) return;
    const { password } = form;
    const code = form.code.trim();
    void run(async () => {
      switch (action.kind) {
        case 'enroll': {
          const result = await api<{ secret: string; otpauthUrl: string }>('/auth/mfa/enroll', {
            method: 'POST',
            body: { password },
          });
          setForm(EMPTY_FORM);
          setSetup(result);
          return;
        }
        case 'disable':
          await api('/auth/mfa/disable', { method: 'POST', body: { password, code } });
          setRecoveryCodes(null);
          return done('Two-step verification is off.');
        case 'regenerate': {
          const result = await api<{ recoveryCodes: string[] }>('/auth/mfa/recovery-codes', {
            method: 'POST',
            body: { password, code },
          });
          setRecoveryCodes(result.recoveryCodes);
          return done('New recovery codes created. Your old codes no longer work.');
        }
        case 'add-passkey':
          await registerPasskey({
            password,
            code: needsCode ? code : undefined,
            name: form.name.trim() || undefined,
          });
          return done('Passkey added.');
        case 'remove-passkey':
          await api(`/auth/passkeys/${encodeURIComponent(action.passkey.id)}`, {
            method: 'DELETE',
            body: { password },
          });
          return done('Passkey removed.');
      }
    });
  };

  const confirmSetup = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const result = await api<{ recoveryCodes: string[]; revokedSessions: number }>(
        '/auth/mfa/enable',
        { method: 'POST', body: { code: form.code.trim() } },
      );
      setRecoveryCodes(result.recoveryCodes);
      onSessionsChanged?.();
      await done(
        result.revokedSessions > 0
          ? 'Two-step verification is on. Your other sessions were signed out.'
          : 'Two-step verification is on.',
      );
    });
  };

  const copy = async (text: string, message: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(message);
    } catch {
      setError('Copying is blocked in this browser. Select the text and copy it yourself.');
    }
  };

  const cancel = (
    <Button variant="ghost" disabled={busy} onClick={() => open(null)}>
      Cancel
    </Button>
  );
  const formError = error ? <Alert variant="danger">{error}</Alert> : null;

  const panel = setup ? (
    <form onSubmit={confirmSetup} className="mt-4 space-y-4 rounded-md border border-border p-4">
      <ol className="list-decimal space-y-2 pl-5 text-sm text-text">
        <li>
          In your authenticator app, add an account and enter this setup key:
          <code className="mt-2 block break-all rounded-md bg-surface-subtle px-3 py-2 font-mono text-base tracking-wider select-all">
            {setup.secret.match(/.{1,4}/g)?.join(' ')}
          </code>
          <span className="mt-2 flex flex-wrap items-center gap-3">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void copy(setup.secret, 'Setup key copied.')}
            >
              Copy setup key
            </Button>
            {setup.otpauthUrl.startsWith('otpauth://') ? (
              <a
                href={setup.otpauthUrl}
                className="font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
              >
                Open in authenticator app
              </a>
            ) : null}
          </span>
        </li>
        <li>Enter the 6-digit code the app shows.</li>
      </ol>
      {formError}
      <Input
        label="Verification code"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={7}
        required
        value={form.code}
        onChange={(event) => setForm((prev) => ({ ...prev, code: event.target.value }))}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={busy}>
          Turn on
        </Button>
        {cancel}
      </div>
    </form>
  ) : action ? (
    <form onSubmit={submit} className="mt-4 space-y-4 rounded-md border border-border p-4">
      <p className="text-sm font-medium text-text">
        {action.kind === 'remove-passkey'
          ? `Confirm it’s you to remove “${action.passkey.name}”.`
          : 'Confirm it’s you to continue.'}
      </p>
      {formError}
      {action.kind === 'add-passkey' ? (
        <Input
          label="Passkey name"
          hint="Optional. Helps you recognise it later."
          placeholder="Work laptop"
          maxLength={80}
          value={form.name}
          onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
        />
      ) : null}
      <Input
        label="Confirm your password"
        type="password"
        autoComplete="current-password"
        required
        autoFocus
        value={form.password}
        onChange={(event) => setForm((prev) => ({ ...prev, password: event.target.value }))}
      />
      {needsCode ? (
        <Input
          label="Verification or recovery code"
          hint="A 6-digit code from your authenticator app, or one recovery code."
          autoComplete="one-time-code"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={40}
          required
          value={form.code}
          onChange={(event) => setForm((prev) => ({ ...prev, code: event.target.value }))}
        />
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          loading={busy}
          variant={
            action.kind === 'disable' || action.kind === 'remove-passkey' ? 'danger' : 'primary'
          }
        >
          {SUBMIT_LABELS[action.kind]}
        </Button>
        {cancel}
      </div>
    </form>
  ) : null;

  const passkeyAction = action?.kind === 'add-passkey' || action?.kind === 'remove-passkey';

  return (
    <section aria-labelledby="sign-in-security">
      <Card
        header={
          <h2 id="sign-in-security" className="text-base font-semibold text-text">
            Sign-in security
          </h2>
        }
      >
        <div className="space-y-5">
          {notice ? <Alert variant="success">{notice}</Alert> : null}
          {error && !panel ? <Alert variant="danger">{error}</Alert> : null}
          {loadError ? (
            <Alert variant="danger" title="Security settings could not be loaded">
              <p>{loadError}</p>
              <Button variant="secondary" size="sm" className="mt-2" onClick={() => void load()}>
                Try again
              </Button>
            </Alert>
          ) : null}
          {!status && !loadError ? (
            <p className="text-sm text-text-muted">Loading security settings…</p>
          ) : null}

          {recoveryCodes ? (
            <div className="space-y-3 rounded-md border border-border p-4">
              <h3 className="text-sm font-semibold text-text">Save your recovery codes</h3>
              <p className="text-sm text-text-muted">
                Each code signs you in once if you lose your authenticator. Keep them somewhere
                safe. You won’t see them again.
              </p>
              <ul
                aria-label="Recovery codes"
                className="grid gap-2 rounded-md bg-surface-subtle p-3 font-mono text-sm text-text sm:grid-cols-2"
              >
                {recoveryCodes.map((item) => (
                  <li key={item} className="break-all select-all">
                    {item}
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void copy(recoveryCodes.join('\n'), 'Recovery codes copied.')}
                >
                  Copy codes
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    setRecoveryCodes(null);
                    setNotice(null);
                  }}
                >
                  I’ve saved them
                </Button>
              </div>
            </div>
          ) : null}

          {status ? (
            <>
              <div>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 basis-64">
                    <h3 className="flex items-center gap-2 text-sm font-semibold text-text">
                      Two-step verification
                      <Badge variant={status.enabled ? 'success' : 'neutral'}>
                        {status.enabled ? 'On' : 'Off'}
                      </Badge>
                    </h3>
                    <p className="mt-1 text-sm text-text-muted">
                      {status.enabled
                        ? `Signing in with your password also asks for a code. ${status.recoveryCodesRemaining} recovery ${status.recoveryCodesRemaining === 1 ? 'code' : 'codes'} left.`
                        : status.available
                          ? 'Ask for a code from an authenticator app when you sign in with your password.'
                          : 'Two-step verification is not available on this server yet.'}
                    </p>
                  </div>
                  {!action ? (
                    <div className="flex flex-wrap gap-2">
                      {status.enabled ? (
                        <>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => open({ kind: 'regenerate' })}
                          >
                            New recovery codes
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => open({ kind: 'disable' })}
                          >
                            Turn off
                          </Button>
                        </>
                      ) : status.available ? (
                        <Button size="sm" onClick={() => open({ kind: 'enroll' })}>
                          Set up
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
                {!passkeyAction ? panel : null}
              </div>

              <div className="border-t border-border pt-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 basis-64">
                    <h3 className="text-sm font-semibold text-text">Passkeys</h3>
                    <p className="mt-1 text-sm text-text-muted">
                      {supported
                        ? 'Sign in with your fingerprint, face or device PIN instead of a password.'
                        : 'This browser does not support passkeys.'}
                    </p>
                  </div>
                  {!action && supported ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => open({ kind: 'add-passkey' })}
                    >
                      Add a passkey
                    </Button>
                  ) : null}
                </div>
                {passkeys.length > 0 ? (
                  <ul className="mt-3 divide-y divide-border">
                    {passkeys.map((passkey) => (
                      <li
                        key={passkey.id}
                        className="flex items-center justify-between gap-3 py-3 text-sm"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium text-text">{passkey.name}</p>
                          <p className="text-xs text-text-muted">
                            Added {formatDate(passkey.createdAt)} ·{' '}
                            {passkey.lastUsedAt
                              ? `last used ${formatDate(passkey.lastUsedAt)}`
                              : 'not used yet'}
                          </p>
                        </div>
                        {!action ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`Remove passkey ${passkey.name}`}
                            onClick={() => open({ kind: 'remove-passkey', passkey })}
                          >
                            Remove
                          </Button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {passkeyAction ? panel : null}
              </div>
            </>
          ) : null}
        </div>
      </Card>
    </section>
  );
}
