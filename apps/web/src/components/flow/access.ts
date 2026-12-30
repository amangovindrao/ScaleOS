'use client';

import { useMemo } from 'react';
import { AREAS, fetchAll, type Area } from '@/lib/flow';
import type { Client } from '@/lib/flow-types';
import { formatDay, formatMoney } from '@/lib/format';
import type { MoneyValue } from '@/lib/money';
import type { NavContext } from '@/lib/navigation';
import type { MemberView } from '@/lib/types';
import { useResource } from '@/lib/use-resource';
import { useSession } from '../SessionProvider';
import { fullName } from '../ui';
import { useWorkspace } from '../WorkspaceProvider';

/** What the signed-in user may see and do in this workspace, plus its formatting. */
export function useAccess() {
  const { can, me, isPlatformAdmin } = useSession();
  const { hasFeature, currency, locale, mode } = useWorkspace();
  return useMemo(() => {
    const ctx: NavContext = { can, isPlatformAdmin, hasFeature };
    return {
      ctx,
      can,
      hasFeature,
      currency,
      locale,
      mode,
      userId: me?.user.id ?? '',
      /** True when the user may open an area. */
      sees: (area: Area) => can(AREAS[area].permission) && hasFeature(AREAS[area].feature),
      /** True when the user holds `permission` and the area's feature is on. */
      may: (area: Area, ...permissions: string[]) =>
        hasFeature(AREAS[area].feature) && permissions.every((key) => can(key)),
      money: (amount: MoneyValue | null | undefined, code?: string) =>
        formatMoney(amount, { currency: code ?? currency, locale }),
      day: (value: string | null | undefined) => formatDay(value, locale),
    };
  }, [can, me?.user.id, isPlatformAdmin, hasFeature, currency, locale, mode]);
}

/** Clients for pickers and for showing names next to records that only carry an id. */
export function useClients() {
  const { sees } = useAccess();
  const allowed = sees('clients');
  const resource = useResource(allowed ? 'clients' : null, (signal) =>
    fetchAll<Client>('/clients', {}, { signal }),
  );
  const clients = useMemo(() => resource.data ?? [], [resource.data]);
  const names = useMemo(
    () => new Map(clients.map((client) => [client.id, client.name])),
    [clients],
  );
  return {
    ...resource,
    allowed,
    clients,
    options: clients.map((client) => ({ value: client.id, label: client.name })),
    nameOf: (id: string | null | undefined) => (id ? names.get(id) : undefined),
  };
}

/** Teammates for assignment. Only agencies assign work to others. */
export function useMembers() {
  const { can, mode, userId } = useAccess();
  const { me } = useSession();
  const allowed = mode === 'agency' && can('platform.members.read');
  const resource = useResource(allowed ? 'members' : null, (signal) =>
    fetchAll<MemberView>('/organizations/current/members', { status: 'active' }, { signal }),
  );
  const names = new Map<string, string>();
  if (me) names.set(userId, fullName(me.user.firstName, me.user.lastName, me.user.email));
  for (const member of resource.data ?? []) {
    if (member.memberType !== 'client') {
      names.set(member.userId, fullName(member.firstName, member.lastName, member.email));
    }
  }
  return {
    allowed,
    loading: resource.loading,
    error: resource.error,
    reload: resource.reload,
    options: [...names].map(([value, label]) => ({
      value,
      label: value === userId ? `${label} (you)` : label,
    })),
    nameOf: (id: string | null | undefined) =>
      !id ? 'Unassigned' : id === userId ? 'You' : (names.get(id) ?? 'A teammate'),
  };
}
