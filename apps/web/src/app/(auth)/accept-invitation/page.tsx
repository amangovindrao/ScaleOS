'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState, type FormEvent } from 'react';
import { Alert, Badge, Button, Input } from '@scaleos/ui';
import { api, describeError } from '@/lib/api';
import { useSession } from '@/components/SessionProvider';

interface InvitationPreview {
  organizationId: string;
  organizationName: string;
  email: string;
  roleName: string | null;
  memberType: string;
  status: string;
  expiresAt: string;
  accountExists: boolean;
}

function AcceptInvitationForm() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const router = useRouter();
  const { me, refresh } = useSession();
  const [invitation, setInvitation] = useState<InvitationPreview | null>(null);
  const [loading, setLoading] = useState(Boolean(token));
  const [error, setError] = useState<string | null>(
    token ? null : 'This invitation link is missing its token.',
  );
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [accepted, setAccepted] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    api<{ invitation: InvitationPreview }>(`/invitations/${encodeURIComponent(token)}`)
      .then((response) => {
        if (!cancelled) setInvitation(response.invitation);
      })
      .catch((err) => {
        if (!cancelled) setError(describeError(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const signedInAsInvitee = Boolean(
    me && invitation && me.user.email.toLowerCase() === invitation.email.toLowerCase(),
  );

  const onAccept = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const body = invitation && !invitation.accountExists ? { firstName, lastName, password } : {};
      const response = await api<{ organizationId: string; organizationName: string }>(
        `/invitations/${encodeURIComponent(token)}/accept`,
        { method: 'POST', body },
      );
      await refresh();
      setAccepted(response.organizationName);
      router.replace('/dashboard');
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <p className="text-sm text-text-muted">Checking invitation…</p>;
  if (error && !invitation) {
    return (
      <>
        <h1 className="text-2xl font-semibold tracking-tight">Invitation unavailable</h1>
        <div className="mt-4">
          <Alert variant="danger">{error}</Alert>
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
  if (!invitation) return null;
  if (accepted) {
    return (
      <Alert variant="success">You have joined {accepted}. Redirecting to your dashboard…</Alert>
    );
  }
  if (invitation.status !== 'pending') {
    return (
      <>
        <h1 className="text-2xl font-semibold tracking-tight">Invitation {invitation.status}</h1>
        <div className="mt-4">
          <Alert variant="warning">
            This invitation is {invitation.status}. Ask an organization administrator to send a new
            one.
          </Alert>
        </div>
      </>
    );
  }

  return (
    <>
      <p className="text-xs font-semibold uppercase tracking-wide text-text-subtle">
        Organization invitation
      </p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight">
        Join {invitation.organizationName}
      </h1>
      <div className="mt-3 flex flex-wrap gap-2 text-sm">
        <Badge variant="info">{invitation.email}</Badge>
        {invitation.roleName ? <Badge>{invitation.roleName}</Badge> : null}
      </div>
      {error ? (
        <div className="mt-4">
          <Alert variant="danger">{error}</Alert>
        </div>
      ) : null}

      {invitation.accountExists && !signedInAsInvitee ? (
        <div className="mt-6 space-y-3">
          <Alert variant="info">
            An account already exists for this email. Sign in as {invitation.email} to accept the
            invitation.
          </Alert>
          <Link
            href={`/login?next=${encodeURIComponent(`/accept-invitation?token=${encodeURIComponent(token)}`)}`}
            className="inline-flex h-10 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-text hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-focus-ring"
          >
            Sign in to continue
          </Link>
        </div>
      ) : (
        <form
          onSubmit={(event) => {
            void onAccept(event);
          }}
          className="mt-6 space-y-4"
          noValidate
        >
          {!invitation.accountExists ? (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <Input
                  label="First name"
                  required
                  value={firstName}
                  onChange={(event) => setFirstName(event.target.value)}
                />
                <Input
                  label="Last name"
                  required
                  value={lastName}
                  onChange={(event) => setLastName(event.target.value)}
                />
              </div>
              <Input
                label="Create a password"
                type="password"
                autoComplete="new-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                hint="At least 10 characters with upper and lower case letters and a number."
              />
            </>
          ) : (
            <Alert variant="info">
              You are signed in as {invitation.email}. Accept to join this organization.
            </Alert>
          )}
          <Button type="submit" loading={busy} className="w-full">
            Accept invitation
          </Button>
        </form>
      )}
    </>
  );
}

export default function AcceptInvitationPage() {
  return (
    <Suspense fallback={<p className="text-sm text-text-muted">Loading…</p>}>
      <AcceptInvitationForm />
    </Suspense>
  );
}
