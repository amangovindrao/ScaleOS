'use client';

import { useSyncExternalStore } from 'react';
import { Alert } from '@scaleos/ui';
import { Enrollment } from '@/components/Enrollment';
import { AuthCard, Loading } from '@/components/ui';
import { enrollmentTokenFromHash } from '@/lib/webauthn';

/** undefined on the server, null when the link has no valid token. */
let captured: string | null | undefined;

function readToken(): string | null {
  const fromHash = enrollmentTokenFromHash(window.location.hash);
  if (fromHash) captured = fromHash;
  else if (captured === undefined) captured = null;
  return captured;
}

/** Moves the token out of the address bar and browser history; it stays in memory. */
function subscribe(onChange: () => void): () => void {
  const strip = () => {
    readToken();
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
    onChange();
  };
  strip();
  window.addEventListener('hashchange', strip);
  return () => window.removeEventListener('hashchange', strip);
}

export default function EnrollPage() {
  const token = useSyncExternalStore(subscribe, readToken, () => undefined);
  return (
    <AuthCard
      title="Register your security keys"
      description="The console needs two hardware security keys before you can sign in."
    >
      {token === undefined ? (
        <Loading />
      ) : token ? (
        <Enrollment key={token} token={token} />
      ) : (
        <Alert variant="warning" title="Open your enrollment link">
          Use the full link printed by the owner command on the server. Reloading this page clears
          the link, so open it again.
        </Alert>
      )}
    </AuthCard>
  );
}
