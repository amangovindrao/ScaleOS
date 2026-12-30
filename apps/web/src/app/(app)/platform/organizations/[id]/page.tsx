'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Card } from '@scaleos/ui';
import { api, describeError } from '@/lib/api';
import { useSession } from '@/components/SessionProvider';
import { ErrorBanner, PageHeader, Skeleton, formatDateTime } from '@/components/ui';

interface DetailResponse {
  organization: {
    id: string;
    name: string;
    slug: string;
    status: string;
    ownerUserId: string;
    createdAt: string;
    profile: {
      description: string | null;
      businessType: string | null;
      website: string | null;
      contactEmail: string | null;
      contactPhone: string | null;
      city: string | null;
      state: string | null;
      country: string | null;
    };
  };
  settings: {
    timezone: string;
    locale: string;
    currency: string;
    brandName: string | null;
    dateFormat: string;
    timeFormat: string;
  } | null;
  counts: { members: number; pendingInvitations: number; departments: number; teams: number };
  subscription: {
    status: string;
    trialEndsAt: string | null;
    currentPeriodEnd: string | null;
    plan: { key: string; name: string; priceMonthly: string; currency: string; trialDays: number };
  } | null;
}

export default function PlatformOrganizationDetailPage() {
  const params = useParams<{ id: string }>();
  const { platformPermissions } = useSession();
  const id = params?.id ?? '';
  const [data, setData] = useState<DetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const canRead = platformPermissions.includes('platform.organization.read');

  const load = useCallback(async () => {
    if (!id || !canRead) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      setData(await api<DetailResponse>(`/platform/organizations/${id}`));
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, [id, canRead]);

  useEffect(() => {
    const handle = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(handle);
  }, [load]);

  if (!canRead) {
    return (
      <Alert variant="danger">Platform access is required to view organization details.</Alert>
    );
  }

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-40" />
        <Skeleton className="h-40" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="space-y-4">
        <Link href="/platform" className="text-sm font-medium text-primary hover:underline">
          Back to platform administration
        </Link>
        <ErrorBanner message={error ?? 'Organization not found.'} onRetry={() => void load()} />
      </div>
    );
  }

  const { organization, settings, counts, subscription } = data;

  return (
    <div className="space-y-6">
      <Link href="/platform" className="text-sm font-medium text-primary hover:underline">
        Back to platform administration
      </Link>
      <PageHeader
        title={organization.name}
        description={
          organization.profile.description || `Organization profile for ${organization.name}.`
        }
        actions={
          <Badge
            variant={
              organization.status === 'active'
                ? 'success'
                : organization.status === 'suspended'
                  ? 'danger'
                  : 'warning'
            }
          >
            {organization.status}
          </Badge>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: 'Members', value: counts.members },
          { label: 'Pending invitations', value: counts.pendingInvitations },
          { label: 'Departments', value: counts.departments },
          { label: 'Teams', value: counts.teams },
        ].map((item) => (
          <Card key={item.label}>
            <p className="text-sm text-text-muted">{item.label}</p>
            <p className="mt-1 text-3xl font-semibold tabular-nums">{item.value}</p>
          </Card>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card header={<h2 className="text-base font-semibold text-text">Business profile</h2>}>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
            {[
              ['Slug', organization.slug],
              ['Business type', organization.profile.businessType ?? '—'],
              ['Website', organization.profile.website ?? '—'],
              ['Contact email', organization.profile.contactEmail ?? '—'],
              ['Phone', organization.profile.contactPhone ?? '—'],
              [
                'Location',
                [
                  organization.profile.city,
                  organization.profile.state,
                  organization.profile.country,
                ]
                  .filter(Boolean)
                  .join(', ') || '—',
              ],
              ['Created', formatDateTime(organization.createdAt)],
              ['Owner user', organization.ownerUserId],
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="text-text-muted">{label}</dt>
                <dd className="break-words text-text">{value}</dd>
              </div>
            ))}
          </dl>
        </Card>

        <div className="space-y-6">
          <Card
            header={<h2 className="text-base font-semibold text-text">Localization & branding</h2>}
          >
            {settings ? (
              <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
                <div>
                  <dt className="text-text-muted">Time zone</dt>
                  <dd className="text-text">{settings.timezone}</dd>
                </div>
                <div>
                  <dt className="text-text-muted">Locale</dt>
                  <dd className="text-text">{settings.locale}</dd>
                </div>
                <div>
                  <dt className="text-text-muted">Currency</dt>
                  <dd className="text-text">{settings.currency}</dd>
                </div>
                <div>
                  <dt className="text-text-muted">Brand name</dt>
                  <dd className="text-text">{settings.brandName ?? '—'}</dd>
                </div>
                <div>
                  <dt className="text-text-muted">Date format</dt>
                  <dd className="text-text">{settings.dateFormat}</dd>
                </div>
                <div>
                  <dt className="text-text-muted">Time format</dt>
                  <dd className="text-text">{settings.timeFormat}</dd>
                </div>
              </dl>
            ) : (
              <p className="text-sm text-text-muted">
                No settings record exists for this organization.
              </p>
            )}
          </Card>

          <Card header={<h2 className="text-base font-semibold text-text">Subscription</h2>}>
            {subscription ? (
              <dl className="space-y-2 text-sm">
                <div className="flex justify-between gap-2">
                  <dt className="text-text-muted">Plan</dt>
                  <dd className="font-medium text-text">{subscription.plan.name}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-text-muted">Status</dt>
                  <dd>
                    <Badge
                      variant={
                        subscription.status === 'active'
                          ? 'success'
                          : subscription.status === 'trialing'
                            ? 'info'
                            : 'warning'
                      }
                    >
                      {subscription.status}
                    </Badge>
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-text-muted">Monthly price</dt>
                  <dd className="tabular-nums text-text">
                    {subscription.plan.currency} {subscription.plan.priceMonthly}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-text-muted">Trial ends</dt>
                  <dd className="text-text">{formatDateTime(subscription.trialEndsAt)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-text-muted">Current period ends</dt>
                  <dd className="text-text">{formatDateTime(subscription.currentPeriodEnd)}</dd>
                </div>
              </dl>
            ) : (
              <p className="text-sm text-text-muted">
                No subscription is configured for this organization.
              </p>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
