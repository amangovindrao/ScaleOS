'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState, type FormEvent } from 'react';
import { Alert, Badge, Button, Card } from '@scaleos/ui';
import { api, buildQuery, describeError } from '@/lib/api';
import type { AuditEventView, OrganizationDetail, Paginated } from '@/lib/types';
import { useSession } from '@/components/SessionProvider';
import { useWorkspace } from '@/components/WorkspaceProvider';
import { BradSettings } from '@/components/brad/BradSettings';
import { useTheme } from '@/components/ThemeProvider';
import { panelModeFromOrganization, type PanelMode } from '@/lib/panel';
import {
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  Field,
  Modal,
  PageHeader,
  Pagination,
  TableSkeleton,
  formatDateTime,
  selectClass,
  textareaClass,
} from '@/components/ui';

type Tab =
  | 'general'
  | 'localization'
  | 'branding'
  | 'team'
  | 'notifications'
  | 'security'
  | 'integrations'
  | 'audit'
  | 'brad';

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'general', label: 'General' },
  { id: 'localization', label: 'Localization' },
  { id: 'branding', label: 'Branding' },
  { id: 'team', label: 'Team defaults' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'security', label: 'Security' },
  { id: 'integrations', label: 'Integrations' },
  { id: 'audit', label: 'Audit log' },
  { id: 'brad', label: 'Brad' },
];

interface SettingsResponse {
  localization: {
    timezone: string;
    locale: string;
    currency: string;
    dateFormat: string;
    timeFormat: '12h' | '24h';
  };
  branding: {
    brandName: string | null;
    brandPrimaryColor: string | null;
    brandSecondaryColor: string | null;
    logoUrl: string | null;
  };
  teamDefaults: { defaultRoleKey: string | null };
  notifications: {
    emailEnabled?: boolean;
    inAppEnabled?: boolean;
    digestFrequency?: 'instant' | 'daily' | 'weekly';
    slackWebhookUrl?: string | null;
    telegramBotToken?: string | null;
    telegramChatId?: string | null;
  };
  security: {
    passwordPolicy: {
      minLength: number;
      requireUppercase: boolean;
      requireLowercase: boolean;
      requireNumber: boolean;
      requireSymbol: boolean;
    };
    session: { ttlHours?: number; idleTimeoutMinutes?: number; singleSession?: boolean };
    loginRestrictions: { allowedEmailDomains?: string[]; requireStrongPassword?: boolean };
  } | null;
}

interface IntegrationView {
  id: string;
  providerKey: string;
  name: string;
  status: string;
  secretRef: string | null;
  createdAt: string;
}

const inputClass =
  'h-10 w-full rounded-md border border-border-strong bg-surface px-3 text-sm text-text placeholder:text-text-subtle focus-visible:outline-2 focus-visible:outline-focus-ring disabled:cursor-not-allowed disabled:opacity-60';

function SettingsView() {
  const { theme, setTheme } = useTheme();
  const searchParams = useSearchParams();
  const { can, me } = useSession();
  const workspace = useWorkspace();
  const [workspaceType, setWorkspaceType] = useState<PanelMode>('agency');
  const initialTab = (searchParams.get('tab') as Tab | null) ?? 'general';
  const [tab, setTab] = useState<Tab>(
    TABS.some((item) => item.id === initialTab) ? initialTab : 'general',
  );

  const canManageOrg = can('platform.organization.manage');
  const canManageSecurity = can('platform.security.manage');

  const [org, setOrg] = useState<OrganizationDetail | null>(null);
  const [settings, setSettings] = useState<SettingsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [general, setGeneral] = useState({
    name: '',
    description: '',
    businessType: '',
    website: '',
    contactEmail: '',
    contactPhone: '',
    addressLine1: '',
    addressLine2: '',
    city: '',
    state: '',
    postalCode: '',
    country: '',
    logoUrl: '',
  });
  const [localization, setLocalization] = useState({
    timezone: 'Asia/Kolkata',
    locale: 'en-IN',
    currency: 'INR',
    dateFormat: 'dd MMM yyyy',
    timeFormat: '12h' as '12h' | '24h',
  });
  const [branding, setBranding] = useState({
    brandName: '',
    brandPrimaryColor: '',
    brandSecondaryColor: '',
    logoUrl: '',
  });
  const [defaultRoleKey, setDefaultRoleKey] = useState('');
  const [notifications, setNotifications] = useState({
    emailEnabled: true,
    inAppEnabled: true,
    digestFrequency: 'daily' as 'instant' | 'daily' | 'weekly',
    slackWebhookUrl: '',
    telegramBotToken: '',
    telegramChatId: '',
  });
  const [security, setSecurity] = useState({
    minLength: 10,
    requireUppercase: true,
    requireLowercase: true,
    requireNumber: true,
    requireSymbol: false,
    ttlHours: 168,
    idleTimeoutMinutes: 0,
    singleSession: false,
    allowedEmailDomains: '',
  });

  const [roles, setRoles] = useState<Array<{ key: string; name: string }>>([]);
  const [audit, setAudit] = useState<Paginated<AuditEventView> | null>(null);
  const [auditPage, setAuditPage] = useState(1);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditAction, setAuditAction] = useState('');

  const [integrations, setIntegrations] = useState<IntegrationView[] | null>(null);
  const [integrationError, setIntegrationError] = useState<string | null>(null);
  const [integrationOpen, setIntegrationOpen] = useState(false);
  const [integrationForm, setIntegrationForm] = useState({
    providerKey: '',
    name: '',
    secretRef: '',
  });
  const [integrationBusy, setIntegrationBusy] = useState(false);
  const [disconnecting, setDisconnecting] = useState<IntegrationView | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [orgResponse, settingsResponse] = await Promise.all([
        api<{ organization: OrganizationDetail }>('/organizations/current'),
        api<SettingsResponse>('/organizations/current/settings'),
      ]);
      const currentOrg = orgResponse.organization;
      setOrg(currentOrg);
      setWorkspaceType(panelModeFromOrganization(currentOrg));
      setSettings(settingsResponse);
      setGeneral({
        name: currentOrg.name,
        description: currentOrg.profile.description ?? '',
        businessType: currentOrg.profile.businessType ?? '',
        website: currentOrg.profile.website ?? '',
        contactEmail: currentOrg.profile.contactEmail ?? '',
        contactPhone: currentOrg.profile.contactPhone ?? '',
        addressLine1: currentOrg.profile.addressLine1 ?? '',
        addressLine2: currentOrg.profile.addressLine2 ?? '',
        city: currentOrg.profile.city ?? '',
        state: currentOrg.profile.state ?? '',
        postalCode: currentOrg.profile.postalCode ?? '',
        country: currentOrg.profile.country ?? '',
        logoUrl: currentOrg.profile.logoUrl ?? '',
      });
      setLocalization(settingsResponse.localization);
      setBranding({
        brandName: settingsResponse.branding.brandName ?? '',
        brandPrimaryColor: settingsResponse.branding.brandPrimaryColor ?? '',
        brandSecondaryColor: settingsResponse.branding.brandSecondaryColor ?? '',
        logoUrl: settingsResponse.branding.logoUrl ?? '',
      });
      setDefaultRoleKey(settingsResponse.teamDefaults.defaultRoleKey ?? '');
      setNotifications({
        emailEnabled: settingsResponse.notifications.emailEnabled ?? true,
        inAppEnabled: settingsResponse.notifications.inAppEnabled ?? true,
        digestFrequency: settingsResponse.notifications.digestFrequency ?? 'daily',
        slackWebhookUrl: settingsResponse.notifications.slackWebhookUrl ?? '',
        telegramBotToken: settingsResponse.notifications.telegramBotToken ?? '',
        telegramChatId: settingsResponse.notifications.telegramChatId ?? '',
      });
      if (settingsResponse.security) {
        setSecurity({
          minLength: settingsResponse.security.passwordPolicy.minLength,
          requireUppercase: settingsResponse.security.passwordPolicy.requireUppercase,
          requireLowercase: settingsResponse.security.passwordPolicy.requireLowercase,
          requireNumber: settingsResponse.security.passwordPolicy.requireNumber,
          requireSymbol: settingsResponse.security.passwordPolicy.requireSymbol,
          ttlHours: settingsResponse.security.session.ttlHours ?? 168,
          idleTimeoutMinutes: settingsResponse.security.session.idleTimeoutMinutes ?? 0,
          singleSession: settingsResponse.security.session.singleSession ?? false,
          allowedEmailDomains: (
            settingsResponse.security.loginRestrictions.allowedEmailDomains ?? []
          ).join(', '),
        });
      }
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const handle = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(handle);
  }, [load]);

  useEffect(() => {
    if (!can('platform.roles.read')) return;
    api<{ items: Array<{ key: string; name: string; isAssignable: boolean }> }>('/roles')
      .then((response) => setRoles(response.items.filter((role) => role.isAssignable)))
      .catch(() => setRoles([]));
  }, [can]);

  const loadAudit = useCallback(async () => {
    if (!can('platform.audit.read')) return;
    setAuditLoading(true);
    try {
      setAudit(
        await api<Paginated<AuditEventView>>(
          `/organizations/current/audit-logs${buildQuery({ page: auditPage, pageSize: 20, action: auditAction.trim() })}`,
        ),
      );
    } catch (err) {
      setError(describeError(err));
    } finally {
      setAuditLoading(false);
    }
  }, [auditAction, auditPage, can]);

  const loadIntegrations = useCallback(async () => {
    if (!can('integrations.connections.read')) {
      setIntegrations([]);
      return;
    }
    try {
      const response = await api<{ items: IntegrationView[] }>(
        '/organizations/current/integrations',
      );
      setIntegrations(Array.isArray(response.items) ? response.items : []);
      setIntegrationError(null);
    } catch (err) {
      setIntegrationError(describeError(err));
      setIntegrations([]);
    }
  }, [can]);

  useEffect(() => {
    const handle = setTimeout(() => {
      if (tab === 'audit') void loadAudit();
      if (tab === 'integrations') void loadIntegrations();
    }, 0);
    return () => clearTimeout(handle);
  }, [tab, loadAudit, loadIntegrations]);

  const saveSection = async (
    section: 'general' | 'localization' | 'branding' | 'team' | 'notifications',
    body: Record<string, unknown>,
  ) => {
    setSaving(true);
    setNotice(null);
    setError(null);
    try {
      await api('/organizations/current/settings', { method: 'PATCH', body: { [section]: body } });
      if (section === 'general' && org && workspaceType !== panelModeFromOrganization(org)) {
        await api('/organizations/current/workspace-type', {
          method: 'POST',
          body: { workspaceType },
        });
      }
      setNotice('Settings saved.');
      await load();
      if (section === 'general') await workspace.reload();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setSaving(false);
    }
  };

  const submitGeneral = (event: FormEvent) => {
    event.preventDefault();
    void saveSection('general', {
      name: general.name.trim(),
      description: general.description.trim() || null,
      businessType: general.businessType.trim() || null,
      website: general.website.trim() || null,
      contactEmail: general.contactEmail.trim() || null,
      contactPhone: general.contactPhone.trim() || null,
      addressLine1: general.addressLine1.trim() || null,
      addressLine2: general.addressLine2.trim() || null,
      city: general.city.trim() || null,
      state: general.state.trim() || null,
      postalCode: general.postalCode.trim() || null,
      country: general.country.trim().toUpperCase().slice(0, 2) || null,
      logoUrl: general.logoUrl.trim() || null,
    });
  };

  const submitSecurity = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setNotice(null);
    setError(null);
    try {
      await api('/organizations/current/security', {
        method: 'PATCH',
        body: {
          passwordPolicy: {
            minLength: security.minLength,
            requireUppercase: security.requireUppercase,
            requireLowercase: security.requireLowercase,
            requireNumber: security.requireNumber,
            requireSymbol: security.requireSymbol,
          },
          session: {
            ttlHours: security.ttlHours,
            singleSession: security.singleSession,
            ...(security.idleTimeoutMinutes >= 5
              ? { idleTimeoutMinutes: security.idleTimeoutMinutes }
              : {}),
          },
          loginRestrictions: {
            allowedEmailDomains: security.allowedEmailDomains
              .split(',')
              .map((item) => item.trim().toLowerCase())
              .filter(Boolean),
          },
        },
      });
      setNotice('Security settings saved.');
      await load();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setSaving(false);
    }
  };

  const createIntegration = async (event: FormEvent) => {
    event.preventDefault();
    setIntegrationBusy(true);
    setIntegrationError(null);
    try {
      await api('/organizations/current/integrations', {
        method: 'POST',
        body: {
          providerKey: integrationForm.providerKey.trim(),
          name: integrationForm.name.trim(),
          secretRef: integrationForm.secretRef.trim() || null,
        },
      });
      setIntegrationOpen(false);
      setIntegrationForm({ providerKey: '', name: '', secretRef: '' });
      await loadIntegrations();
    } catch (err) {
      setIntegrationError(describeError(err));
    } finally {
      setIntegrationBusy(false);
    }
  };

  const disconnectIntegration = async () => {
    if (!disconnecting) return;
    try {
      await api(`/organizations/current/integrations/${disconnecting.id}`, { method: 'DELETE' });
      setDisconnecting(null);
      await loadIntegrations();
    } catch (err) {
      setIntegrationError(describeError(err));
      setDisconnecting(null);
    }
  };

  if (loading && !org) {
    return (
      <div className="space-y-4">
        <PageHeader title="Organization settings" />
        <TableSkeleton rows={6} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Organization settings"
        description={
          org
            ? `Configure ${org.name}: profile, localization, branding, security and integrations.`
            : undefined
        }
      />
      {notice ? <Alert variant="success">{notice}</Alert> : null}
      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}

      <div
        className="flex flex-wrap gap-1 rounded-lg border border-border bg-surface p-1"
        role="tablist"
        aria-label="Settings sections"
      >
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={`h-9 rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-focus-ring ${
              tab === item.id
                ? 'bg-primary-soft text-primary'
                : 'text-text-muted hover:bg-surface-subtle'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'general' ? (
        <Card>
          <h2 className="font-semibold">Theme</h2>
          <p className="mt-1 text-sm text-text-muted">This also changes Brad and the rest of ScaleOs.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {(['light', 'dark', 'system'] as const).map((choice) => (
              <Button
                key={choice}
                type="button"
                size="sm"
                variant={theme === choice ? 'primary' : 'secondary'}
                onClick={() => setTheme(choice)}
              >
                {choice === 'system' ? 'System default' : choice === 'light' ? 'Light' : 'Dark'}
              </Button>
            ))}
          </div>
          <form onSubmit={submitGeneral} className="mt-6 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Organization name">
                <input
                  required
                  minLength={2}
                  maxLength={200}
                  className={inputClass}
                  value={general.name}
                  disabled={!canManageOrg}
                  onChange={(event) =>
                    setGeneral((prev) => ({ ...prev, name: event.target.value }))
                  }
                />
              </Field>
              <Field
                label="Workspace type"
                hint="Sets the menu and home screen for everyone in this workspace."
              >
                <select
                  className={selectClass}
                  value={workspaceType}
                  disabled={!canManageOrg}
                  onChange={(event) => setWorkspaceType(event.target.value as PanelMode)}
                >
                  <option value="freelancer">Solo freelancer</option>
                  <option value="agency">Agency or team</option>
                </select>
              </Field>
              <Field label="Business type">
                <input
                  className={inputClass}
                  value={general.businessType}
                  disabled={!canManageOrg}
                  onChange={(event) =>
                    setGeneral((prev) => ({ ...prev, businessType: event.target.value }))
                  }
                  placeholder="Marketing agency"
                />
              </Field>
              <Field label="Website">
                <input
                  className={inputClass}
                  value={general.website}
                  disabled={!canManageOrg}
                  onChange={(event) =>
                    setGeneral((prev) => ({ ...prev, website: event.target.value }))
                  }
                  placeholder="https://example.com"
                />
              </Field>
              <Field label="Logo URL">
                <input
                  className={inputClass}
                  value={general.logoUrl}
                  disabled={!canManageOrg}
                  onChange={(event) =>
                    setGeneral((prev) => ({ ...prev, logoUrl: event.target.value }))
                  }
                  placeholder="https://example.com/logo.png"
                />
              </Field>
              <Field label="Contact email">
                <input
                  type="email"
                  className={inputClass}
                  value={general.contactEmail}
                  disabled={!canManageOrg}
                  onChange={(event) =>
                    setGeneral((prev) => ({ ...prev, contactEmail: event.target.value }))
                  }
                />
              </Field>
              <Field label="Contact phone">
                <input
                  className={inputClass}
                  value={general.contactPhone}
                  disabled={!canManageOrg}
                  onChange={(event) =>
                    setGeneral((prev) => ({ ...prev, contactPhone: event.target.value }))
                  }
                />
              </Field>
            </div>
            <Field label="Description">
              <textarea
                className={textareaClass}
                maxLength={2000}
                value={general.description}
                disabled={!canManageOrg}
                onChange={(event) =>
                  setGeneral((prev) => ({ ...prev, description: event.target.value }))
                }
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Address line 1">
                <input
                  className={inputClass}
                  value={general.addressLine1}
                  disabled={!canManageOrg}
                  onChange={(event) =>
                    setGeneral((prev) => ({ ...prev, addressLine1: event.target.value }))
                  }
                />
              </Field>
              <Field label="Address line 2">
                <input
                  className={inputClass}
                  value={general.addressLine2}
                  disabled={!canManageOrg}
                  onChange={(event) =>
                    setGeneral((prev) => ({ ...prev, addressLine2: event.target.value }))
                  }
                />
              </Field>
              <Field label="City">
                <input
                  className={inputClass}
                  value={general.city}
                  disabled={!canManageOrg}
                  onChange={(event) =>
                    setGeneral((prev) => ({ ...prev, city: event.target.value }))
                  }
                />
              </Field>
              <Field label="State">
                <input
                  className={inputClass}
                  value={general.state}
                  disabled={!canManageOrg}
                  onChange={(event) =>
                    setGeneral((prev) => ({ ...prev, state: event.target.value }))
                  }
                />
              </Field>
              <Field label="Postal code">
                <input
                  className={inputClass}
                  value={general.postalCode}
                  disabled={!canManageOrg}
                  onChange={(event) =>
                    setGeneral((prev) => ({ ...prev, postalCode: event.target.value }))
                  }
                />
              </Field>
              <Field label="Country code" hint="Two-letter ISO code such as IN or US.">
                <input
                  className={inputClass}
                  maxLength={2}
                  value={general.country}
                  disabled={!canManageOrg}
                  onChange={(event) =>
                    setGeneral((prev) => ({ ...prev, country: event.target.value.toUpperCase() }))
                  }
                />
              </Field>
            </div>
            {canManageOrg ? (
              <Button type="submit" loading={saving}>
                Save general settings
              </Button>
            ) : (
              <p className="text-sm text-text-muted">
                You have read-only access to organization settings.
              </p>
            )}
          </form>
        </Card>
      ) : null}

      {tab === 'localization' ? (
        <Card>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              void saveSection('localization', localization);
            }}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Time zone">
                <input
                  className={inputClass}
                  value={localization.timezone}
                  disabled={!canManageOrg}
                  onChange={(event) =>
                    setLocalization((prev) => ({ ...prev, timezone: event.target.value }))
                  }
                  placeholder="Asia/Kolkata"
                />
              </Field>
              <Field label="Language / locale">
                <input
                  className={inputClass}
                  value={localization.locale}
                  disabled={!canManageOrg}
                  onChange={(event) =>
                    setLocalization((prev) => ({ ...prev, locale: event.target.value }))
                  }
                  placeholder="en-IN"
                />
              </Field>
              <Field label="Currency">
                <input
                  className={inputClass}
                  maxLength={3}
                  value={localization.currency}
                  disabled={!canManageOrg}
                  onChange={(event) =>
                    setLocalization((prev) => ({
                      ...prev,
                      currency: event.target.value.toUpperCase(),
                    }))
                  }
                  placeholder="INR"
                />
              </Field>
              <Field label="Date format">
                <select
                  className={selectClass}
                  value={localization.dateFormat}
                  disabled={!canManageOrg}
                  onChange={(event) =>
                    setLocalization((prev) => ({ ...prev, dateFormat: event.target.value }))
                  }
                >
                  <option value="dd MMM yyyy">dd MMM yyyy</option>
                  <option value="DD/MM/YYYY">DD/MM/YYYY</option>
                  <option value="MM/DD/YYYY">MM/DD/YYYY</option>
                  <option value="YYYY-MM-DD">YYYY-MM-DD</option>
                </select>
              </Field>
              <Field label="Time format">
                <select
                  className={selectClass}
                  value={localization.timeFormat}
                  disabled={!canManageOrg}
                  onChange={(event) =>
                    setLocalization((prev) => ({
                      ...prev,
                      timeFormat: event.target.value as '12h' | '24h',
                    }))
                  }
                >
                  <option value="12h">12-hour</option>
                  <option value="24h">24-hour</option>
                </select>
              </Field>
            </div>
            {canManageOrg ? (
              <Button type="submit" loading={saving}>
                Save localization
              </Button>
            ) : null}
          </form>
        </Card>
      ) : null}

      {tab === 'branding' ? (
        <Card>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              void saveSection('branding', {
                brandName: branding.brandName.trim() || null,
                brandPrimaryColor: branding.brandPrimaryColor.trim() || null,
                brandSecondaryColor: branding.brandSecondaryColor.trim() || null,
              });
            }}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Organization display name">
                <input
                  className={inputClass}
                  value={branding.brandName}
                  disabled={!canManageOrg}
                  onChange={(event) =>
                    setBranding((prev) => ({ ...prev, brandName: event.target.value }))
                  }
                  placeholder="Northstar Digital"
                />
              </Field>
              <Field label="Organization logo URL" hint="Saved in General settings.">
                <input
                  className={inputClass}
                  value={branding.logoUrl}
                  disabled
                  onChange={(event) =>
                    setBranding((prev) => ({ ...prev, logoUrl: event.target.value }))
                  }
                />
              </Field>
              <Field label="Primary brand color">
                <div className="flex gap-2">
                  <input
                    type="color"
                    aria-label="Pick primary color"
                    className="h-10 w-12 rounded border border-border-strong"
                    value={branding.brandPrimaryColor || '#2563eb'}
                    disabled={!canManageOrg}
                    onChange={(event) =>
                      setBranding((prev) => ({ ...prev, brandPrimaryColor: event.target.value }))
                    }
                  />
                  <input
                    className={inputClass}
                    value={branding.brandPrimaryColor}
                    disabled={!canManageOrg}
                    onChange={(event) =>
                      setBranding((prev) => ({ ...prev, brandPrimaryColor: event.target.value }))
                    }
                    placeholder="#2563eb"
                  />
                </div>
              </Field>
              <Field label="Secondary brand color">
                <div className="flex gap-2">
                  <input
                    type="color"
                    aria-label="Pick secondary color"
                    className="h-10 w-12 rounded border border-border-strong"
                    value={branding.brandSecondaryColor || '#64748b'}
                    disabled={!canManageOrg}
                    onChange={(event) =>
                      setBranding((prev) => ({ ...prev, brandSecondaryColor: event.target.value }))
                    }
                  />
                  <input
                    className={inputClass}
                    value={branding.brandSecondaryColor}
                    disabled={!canManageOrg}
                    onChange={(event) =>
                      setBranding((prev) => ({ ...prev, brandSecondaryColor: event.target.value }))
                    }
                    placeholder="#64748b"
                  />
                </div>
              </Field>
            </div>
            <p className="text-sm text-text-muted">
              White-label options will build on these brand settings in a later phase.
            </p>
            {canManageOrg ? (
              <Button type="submit" loading={saving}>
                Save branding
              </Button>
            ) : null}
          </form>
        </Card>
      ) : null}

      {tab === 'team' ? (
        <Card>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              void saveSection('team', { defaultRoleKey: defaultRoleKey || null });
            }}
          >
            <Field
              label="Default role for new members"
              hint="Used as the starting role when inviting a new member."
            >
              <select
                className={selectClass}
                value={defaultRoleKey}
                disabled={!canManageOrg}
                onChange={(event) => setDefaultRoleKey(event.target.value)}
              >
                <option value="">No default</option>
                {roles.map((role) => (
                  <option key={role.key} value={role.key}>
                    {role.name}
                  </option>
                ))}
              </select>
            </Field>
            <p className="text-sm text-text-muted">
              Departments and teams are managed on their own pages in the navigation.
            </p>
            {canManageOrg ? (
              <Button type="submit" loading={saving}>
                Save team defaults
              </Button>
            ) : null}
          </form>
        </Card>
      ) : null}

      {tab === 'notifications' ? (
        <Card>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              void saveSection('notifications', notifications);
            }}
          >
            <label className="flex min-h-10 items-center gap-3 text-sm">
              <input
                type="checkbox"
                className="h-4 w-4"
                checked={notifications.emailEnabled}
                disabled={!canManageOrg}
                onChange={(event) =>
                  setNotifications((prev) => ({ ...prev, emailEnabled: event.target.checked }))
                }
              />
              Organization email notifications
            </label>
            <label className="flex min-h-10 items-center gap-3 text-sm">
              <input
                type="checkbox"
                className="h-4 w-4"
                checked={notifications.inAppEnabled}
                disabled={!canManageOrg}
                onChange={(event) =>
                  setNotifications((prev) => ({ ...prev, inAppEnabled: event.target.checked }))
                }
              />
              In-app notifications
            </label>
            <Field label="Digest frequency">
              <select
                className={selectClass}
                value={notifications.digestFrequency}
                disabled={!canManageOrg}
                onChange={(event) =>
                  setNotifications((prev) => ({
                    ...prev,
                    digestFrequency: event.target.value as 'instant' | 'daily' | 'weekly',
                  }))
                }
              >
                <option value="instant">Instant</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
              </select>
            </Field>
            <Field label="Slack incoming webhook">
              <input
                className="h-10 w-full rounded-md border border-border-strong px-3 text-sm"
                value={notifications.slackWebhookUrl}
                disabled={!canManageOrg}
                placeholder="https://hooks.slack.com/services/..."
                onChange={(event) =>
                  setNotifications((prev) => ({ ...prev, slackWebhookUrl: event.target.value }))
                }
              />
            </Field>
            <Field label="Telegram bot token">
              <input
                className="h-10 w-full rounded-md border border-border-strong px-3 text-sm"
                value={notifications.telegramBotToken}
                disabled={!canManageOrg}
                onChange={(event) =>
                  setNotifications((prev) => ({ ...prev, telegramBotToken: event.target.value }))
                }
              />
            </Field>
            <Field label="Telegram chat id">
              <input
                className="h-10 w-full rounded-md border border-border-strong px-3 text-sm"
                value={notifications.telegramChatId}
                disabled={!canManageOrg}
                onChange={(event) =>
                  setNotifications((prev) => ({ ...prev, telegramChatId: event.target.value }))
                }
              />
            </Field>
            <p className="text-xs text-text-subtle">
              Slack and Telegram receive the same connect and deadline reminders Brad speaks.
            </p>
            <p className="text-xs text-text-subtle">
              Email delivery is{' '}
              {me?.flags.emailDeliveryConfigured
                ? 'configured on this server.'
                : 'not configured on this server, so only in-app notifications can be used.'}
            </p>
            {canManageOrg ? (
              <Button type="submit" loading={saving}>
                Save notification preferences
              </Button>
            ) : null}
          </form>
        </Card>
      ) : null}

      {tab === 'security' ? (
        <div className="space-y-6">
          {settings?.security ? (
            <Card>
              <form
                onSubmit={(event) => {
                  void submitSecurity(event);
                }}
                className="space-y-5"
              >
                <fieldset>
                  <legend className="text-sm font-semibold text-text">Password policy</legend>
                  <div className="mt-3 grid gap-4 sm:grid-cols-2">
                    <Field label="Minimum length">
                      <input
                        type="number"
                        min={8}
                        max={128}
                        className={inputClass}
                        value={security.minLength}
                        disabled={!canManageSecurity}
                        onChange={(event) =>
                          setSecurity((prev) => ({
                            ...prev,
                            minLength: Number(event.target.value),
                          }))
                        }
                      />
                    </Field>
                    <div className="grid grid-cols-2 gap-2 text-sm">
                      {(
                        [
                          'requireUppercase',
                          'requireLowercase',
                          'requireNumber',
                          'requireSymbol',
                        ] as const
                      ).map((key) => (
                        <label key={key} className="flex min-h-10 items-center gap-2">
                          <input
                            type="checkbox"
                            className="h-4 w-4"
                            checked={security[key]}
                            disabled={!canManageSecurity}
                            onChange={(event) =>
                              setSecurity((prev) => ({ ...prev, [key]: event.target.checked }))
                            }
                          />
                          {key.replace('require', 'Require ').toLowerCase()}
                        </label>
                      ))}
                    </div>
                  </div>
                </fieldset>
                <fieldset>
                  <legend className="text-sm font-semibold text-text">Sessions</legend>
                  <div className="mt-3 grid gap-4 sm:grid-cols-2">
                    <Field label="Session lifetime (hours)">
                      <input
                        type="number"
                        min={1}
                        max={720}
                        className={inputClass}
                        value={security.ttlHours}
                        disabled={!canManageSecurity}
                        onChange={(event) =>
                          setSecurity((prev) => ({ ...prev, ttlHours: Number(event.target.value) }))
                        }
                      />
                    </Field>
                    <Field
                      label="Idle timeout (minutes)"
                      hint="Leave 0 to use the server default. Minimum 5 when set."
                    >
                      <input
                        type="number"
                        min={0}
                        max={10080}
                        className={inputClass}
                        value={security.idleTimeoutMinutes}
                        disabled={!canManageSecurity}
                        onChange={(event) =>
                          setSecurity((prev) => ({
                            ...prev,
                            idleTimeoutMinutes: Number(event.target.value),
                          }))
                        }
                      />
                    </Field>
                  </div>
                  <label className="mt-3 flex min-h-10 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="h-4 w-4"
                      checked={security.singleSession}
                      disabled={!canManageSecurity}
                      onChange={(event) =>
                        setSecurity((prev) => ({ ...prev, singleSession: event.target.checked }))
                      }
                    />
                    Allow only one active session per user
                  </label>
                </fieldset>
                <fieldset>
                  <legend className="text-sm font-semibold text-text">Login restrictions</legend>
                  <div className="mt-3">
                    <Field
                      label="Allowed email domains"
                      hint="Comma-separated, e.g. agency.com, partner.com. Leave blank to allow any domain."
                    >
                      <input
                        className={inputClass}
                        value={security.allowedEmailDomains}
                        disabled={!canManageSecurity}
                        onChange={(event) =>
                          setSecurity((prev) => ({
                            ...prev,
                            allowedEmailDomains: event.target.value,
                          }))
                        }
                        placeholder="agency.com"
                      />
                    </Field>
                  </div>
                </fieldset>
                {canManageSecurity ? (
                  <Button type="submit" loading={saving}>
                    Save security settings
                  </Button>
                ) : (
                  <p className="text-sm text-text-muted">
                    You need the security management permission to change these settings.
                  </p>
                )}
              </form>
            </Card>
          ) : (
            <EmptyState
              title="Security settings are restricted"
              description="Your role can view the organization but not its security configuration."
            />
          )}
        </div>
      ) : null}

      {tab === 'integrations' ? (
        <Card
          header={
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-text">Integrations</h2>
                <p className="text-sm text-text-muted">
                  Configure connection entries. Connections stay disconnected until a real provider
                  handshake is completed.
                </p>
              </div>
              {can('integrations.connections.create') ? (
                <Button onClick={() => setIntegrationOpen(true)}>Add integration</Button>
              ) : null}
            </div>
          }
        >
          {integrationError ? <Alert variant="danger">{integrationError}</Alert> : null}
          {integrations === null ? (
            <TableSkeleton rows={3} />
          ) : !Array.isArray(integrations) || integrations.length === 0 ? (
            <EmptyState
              title="No integrations configured"
              description="Add a provider entry to store its configuration and a reference to its credentials. Raw secrets are never stored here."
            />
          ) : (
            <ul className="divide-y divide-border">
              {integrations.map((integration) => (
                <li
                  key={integration.id}
                  className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <p className="font-medium text-text">{integration.name}</p>
                    <p className="text-xs text-text-muted">
                      {integration.providerKey} ·{' '}
                      {integration.secretRef
                        ? 'Credential reference saved'
                        : 'No credential reference'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="neutral">{integration.status}</Badge>
                    {can('integrations.connections.delete') ? (
                      <button
                        type="button"
                        onClick={() => setDisconnecting(integration)}
                        className="h-9 rounded-md px-3 text-sm text-danger hover:bg-danger-soft focus-visible:outline-2 focus-visible:outline-focus-ring"
                      >
                        Disconnect
                      </button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      {tab === 'brad' ? <BradSettings /> : null}

      {tab === 'audit' ? (
        <Card
          header={
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <label className="flex-1 text-sm">
                <span className="mb-1 block font-medium text-text">Filter by action</span>
                <input
                  className={inputClass}
                  value={auditAction}
                  onChange={(event) => {
                    setAuditAction(event.target.value);
                    setAuditPage(1);
                  }}
                  placeholder="e.g. member.invited"
                />
              </label>
            </div>
          }
        >
          {!can('platform.audit.read') ? (
            <EmptyState
              title="Audit log access is restricted"
              description="Ask an organization owner for the audit log viewing permission."
            />
          ) : auditLoading && !audit ? (
            <TableSkeleton />
          ) : !audit || audit.items.length === 0 ? (
            <EmptyState
              title="No audit events"
              description="Security and administration actions will appear here as they happen."
            />
          ) : (
            <div className="space-y-4">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead className="border-b border-border text-xs uppercase tracking-wide text-text-subtle">
                    <tr>
                      <th className="py-2 pr-4 font-medium">Action</th>
                      <th className="py-2 pr-4 font-medium">Resource</th>
                      <th className="py-2 pr-4 font-medium">Actor</th>
                      <th className="py-2 pr-4 font-medium">When</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {audit.items.map((event) => (
                      <tr key={event.id}>
                        <td className="py-3 pr-4 font-medium text-text">{event.action}</td>
                        <td className="py-3 pr-4 text-text-muted">
                          {event.resourceType}
                          {event.resourceId ? ` · ${event.resourceId.slice(0, 8)}` : ''}
                        </td>
                        <td className="py-3 pr-4 text-text-muted">
                          {event.actorUserId ?? event.actorType}
                        </td>
                        <td className="py-3 pr-4 text-text-muted">
                          {formatDateTime(event.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination
                page={audit.page}
                pageSize={audit.pageSize}
                total={audit.total}
                onPage={setAuditPage}
              />
            </div>
          )}
        </Card>
      ) : null}

      <Modal
        open={integrationOpen}
        title="Add integration"
        onClose={() => setIntegrationOpen(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setIntegrationOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="integration-form" loading={integrationBusy}>
              Save integration
            </Button>
          </>
        }
      >
        <form
          id="integration-form"
          onSubmit={(event) => {
            void createIntegration(event);
          }}
          className="space-y-4"
        >
          <Field label="Provider key" hint="Lowercase identifier such as google_ads or resend.">
            <input
              required
              minLength={2}
              maxLength={60}
              className={inputClass}
              value={integrationForm.providerKey}
              onChange={(event) =>
                setIntegrationForm((prev) => ({
                  ...prev,
                  providerKey: event.target.value.toLowerCase(),
                }))
              }
            />
          </Field>
          <Field label="Display name">
            <input
              required
              minLength={2}
              maxLength={120}
              className={inputClass}
              value={integrationForm.name}
              onChange={(event) =>
                setIntegrationForm((prev) => ({ ...prev, name: event.target.value }))
              }
            />
          </Field>
          <Field
            label="Credential reference (optional)"
            hint="A reference such as vault://google-ads-production. Never paste a raw secret."
          >
            <input
              maxLength={200}
              className={inputClass}
              value={integrationForm.secretRef}
              onChange={(event) =>
                setIntegrationForm((prev) => ({ ...prev, secretRef: event.target.value }))
              }
            />
          </Field>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(disconnecting)}
        title="Disconnect integration"
        message={
          disconnecting
            ? `Disconnect ${disconnecting.name}? Its stored configuration is removed.`
            : ''
        }
        confirmLabel="Disconnect"
        onConfirm={() => void disconnectIntegration()}
        onCancel={() => setDisconnecting(null)}
      />
    </div>
  );
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<TableSkeleton />}>
      <SettingsView />
    </Suspense>
  );
}
