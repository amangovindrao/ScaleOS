'use client';

import { useRouter } from 'next/navigation';
import { initials } from '@/lib/format';
import { Icon } from '../icons';
import { useSession } from '../SessionProvider';

export function UserCard() {
  const { me, signOut } = useSession();
  const router = useRouter();
  if (!me) return null;
  const name = `${me.user.firstName} ${me.user.lastName}`.trim() || me.user.email;

  const onSignOut = async () => {
    await signOut();
    router.replace('/login');
  };

  return (
    <div className="flex items-center gap-3 px-1">
      <span
        aria-hidden="true"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary-soft text-sm font-bold text-primary"
      >
        {initials(name)}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-text">{name}</p>
        <p className="truncate text-xs text-text-muted">{me.user.email}</p>
      </div>
      <button
        type="button"
        onClick={() => void onSignOut()}
        className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-text-muted hover:bg-surface-subtle hover:text-text"
        aria-label="Sign out"
        title="Sign out"
      >
        <Icon name="logout" className="h-5 w-5" />
      </button>
    </div>
  );
}
