'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { Badge, Button, Card, Input } from '@scaleos/ui';
import {
  Dialog,
  LimitInput,
  LoadError,
  Loading,
  PageHeader,
  ReasonInput,
  Row,
  Section,
  Select,
  StatusBadge,
} from '@/components/ui';
import { api } from '@/lib/api';
import { formatDateTime, formatSetting, groupByCategory, humanize, parseLimit } from '@/lib/format';
import { useAction, useResource } from '@/lib/hooks';
import type { Plan, WorkspaceDetail, WorkspaceFeature } from '@/lib/types';

const SOURCES: Record<WorkspaceFeature['effective']['source'], string> = {
  global_off: 'Off everywhere',
  workspace: 'Override',
  plan: 'Plan',
  default: 'Default',
};

type Editing =
  | { type: 'status' }
  | { type: 'plan' }
  | { type: 'override' | 'remove'; feature: WorkspaceFeature };

interface DialogProps {
  base: string;
  onClose: () => void;
  onSaved: () => void;
}

function toLocalInput(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function OverrideDialog({
  feature,
  base,
  onClose,
  onSaved,
}: DialogProps & { feature: WorkspaceFeature }) {
  const isLimit = feature.kind === 'limit';
  const live = feature.override && !feature.override.expired ? feature.override : null;
  const current = live ? live.limitValue : feature.effective.limit;
  const [enabled, setEnabled] = useState(live ? live.enabled : !feature.effective.enabled);
  const [limit, setLimit] = useState(current === null ? '' : String(current));
  const [expiry, setExpiry] = useState(toLocalInput(live?.expiresAt));
  const [reason, setReason] = useState('');
  const { busy, error, setError, run } = useAction();

  async function save() {
    const limitValue = parseLimit(limit);
    if (isLimit && limitValue === undefined) {
      setError('Enter a whole number, or leave the limit empty.');
      return;
    }
    const expiresAt = expiry ? new Date(expiry) : null;
    if (expiresAt && expiresAt.getTime() <= Date.now()) {
      setError('Choose an expiry in the future.');
      return;
    }
    const ok = await run(async () => {
      await api(`${base}/overrides/${feature.key}`, {
        method: 'PUT',
        body: {
          ...(isLimit ? { limitValue } : { enabled }),
          expiresAt: expiresAt?.toISOString() ?? null,
          ...(reason.trim() ? { reason } : {}),
        },
      });
    });
    if (ok) onSaved();
  }

  return (
    <Dialog
      title={`Override ${feature.name}`}
      confirmLabel="Save override"
      busy={busy}
      error={error}
      onConfirm={() => void save()}
      onClose={onClose}
    >
      {isLimit ? (
        <LimitInput value={limit} onChange={setLimit} />
      ) : (
        <Select
          label="Setting for this workspace"
          value={enabled ? 'on' : 'off'}
          onChange={(value) => setEnabled(value === 'on')}
        >
          <option value="on">On</option>
          <option value="off">Off</option>
        </Select>
      )}
      <Input
        label="Expires (optional)"
        type="datetime-local"
        value={expiry}
        hint="Leave empty to keep the override until you remove it."
        onChange={(event) => setExpiry(event.target.value)}
      />
      <ReasonInput value={reason} onChange={setReason} />
    </Dialog>
  );
}

function RemoveDialog({
  feature,
  base,
  onClose,
  onSaved,
}: DialogProps & { feature: WorkspaceFeature }) {
  const { busy, error, run } = useAction();
  async function remove() {
    const ok = await run(async () => {
      await api(`${base}/overrides/${feature.key}`, { method: 'DELETE' });
    });
    if (ok) onSaved();
  }
  return (
    <Dialog
      title={`Remove the ${feature.name} override?`}
      confirmLabel="Remove override"
      danger
      busy={busy}
      error={error}
      onConfirm={() => void remove()}
      onClose={onClose}
    >
      <p className="text-text-muted">
        {feature.plan
          ? `The workspace goes back to its plan setting: ${formatSetting(feature.kind, feature.plan.enabled, feature.plan.limitValue)}.`
          : 'The workspace goes back to the default setting.'}
      </p>
    </Dialog>
  );
}

function StatusDialog({
  detail,
  base,
  onClose,
  onSaved,
}: DialogProps & { detail: WorkspaceDetail }) {
  const suspend = detail.workspace.status === 'active';
  const [reason, setReason] = useState('');
  const { busy, error, run } = useAction();
  async function save() {
    const ok = await run(async () => {
      await api(`${base}/${suspend ? 'suspend' : 'restore'}`, {
        method: 'POST',
        body: { reason },
      });
    });
    if (ok) onSaved();
  }
  const verb = suspend ? 'Suspend' : 'Restore';
  return (
    <Dialog
      title={`${verb} ${detail.workspace.name}?`}
      confirmLabel={`${verb} workspace`}
      danger={suspend}
      busy={busy}
      error={error}
      onConfirm={() => void save()}
      onClose={onClose}
    >
      <p className="text-text-muted">
        {suspend
          ? 'Every member loses access to this workspace immediately. No data is deleted.'
          : 'Members get access to this workspace again.'}{' '}
        This is recorded in the workspace audit log.
      </p>
      <ReasonInput value={reason} onChange={setReason} required />
    </Dialog>
  );
}

function PlanDialog({
  currentId,
  base,
  onClose,
  onSaved,
}: DialogProps & { currentId: string | undefined }) {
  const plans = useResource<{ items: Plan[] }>('/plans');
  const options = (plans.data?.items ?? []).filter(
    (plan) => plan.isActive && plan.id !== currentId,
  );
  const [chosen, setChosen] = useState('');
  const [reason, setReason] = useState('');
  const { busy, error, run } = useAction();
  const planId = chosen || options[0]?.id || '';

  async function save() {
    if (!planId) return;
    const ok = await run(async () => {
      await api(`${base}/plan`, {
        method: 'PUT',
        body: { planId, ...(reason.trim() ? { reason } : {}) },
      });
    });
    if (ok) onSaved();
  }

  return (
    <Dialog
      title="Change plan"
      confirmLabel="Change plan"
      busy={busy}
      error={error ?? plans.error}
      onConfirm={() => void save()}
      onClose={onClose}
    >
      {plans.loading ? (
        <Loading />
      ) : (
        <Select label="New plan" value={planId} onChange={setChosen}>
          {options.map((plan) => (
            <option key={plan.id} value={plan.id}>
              {plan.name}
            </option>
          ))}
        </Select>
      )}
      <ReasonInput value={reason} onChange={setReason} />
    </Dialog>
  );
}

function describeOverride(feature: WorkspaceFeature): string {
  const plan = feature.plan
    ? `Plan: ${formatSetting(feature.kind, feature.plan.enabled, feature.plan.limitValue)}`
    : 'Not in plan';
  const override = feature.override;
  if (!override) return plan;
  const value = formatSetting(feature.kind, override.enabled, override.limitValue);
  if (override.expired)
    return `${plan} · Override (${value}) expired ${formatDateTime(override.expiresAt)}`;
  return `${plan} · Override ${value}${override.expiresAt ? ` until ${formatDateTime(override.expiresAt)}` : ''}`;
}

export default function WorkspaceDetailPage() {
  const { id } = useParams<{ id: string }>();
  const base = `/workspaces/${encodeURIComponent(id)}`;
  const { data, error, loading, reload } = useResource<WorkspaceDetail>(base);
  const [editing, setEditing] = useState<Editing | null>(null);

  const back = (
    <Link href="/workspaces" className="text-sm font-semibold text-text-muted hover:text-primary">
      ← All workspaces
    </Link>
  );
  if (!data) {
    return (
      <>
        {back}
        {loading ? <Loading /> : null}
        {error ? <LoadError message={error} onRetry={reload} /> : null}
      </>
    );
  }

  const { workspace, subscription, usage } = data;
  const dialog: DialogProps = {
    base,
    onClose: () => setEditing(null),
    onSaved: () => {
      setEditing(null);
      reload();
    },
  };
  const facts: Array<[string, string]> = [
    ['Active members', usage.activeMembers.toLocaleString()],
    ['Active projects', usage.activeProjects.toLocaleString()],
    ['Active clients', usage.activeClients.toLocaleString()],
  ];

  return (
    <>
      {back}
      <PageHeader
        title={workspace.name}
        description={`${humanize(workspace.workspaceType)} workspace · ${workspace.slug} · Created ${formatDateTime(workspace.createdAt)}`}
        actions={
          workspace.status === 'active' || workspace.status === 'suspended' ? (
            <Button
              variant={workspace.status === 'active' ? 'danger' : 'primary'}
              onClick={() => setEditing({ type: 'status' })}
            >
              {workspace.status === 'active' ? 'Suspend' : 'Restore'}
            </Button>
          ) : null
        }
      />
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={workspace.status} />
            <span className="font-semibold">
              {subscription?.plan?.name ?? 'No live subscription'}
            </span>
            {subscription ? <StatusBadge status={subscription.status} /> : null}
            {subscription?.trialEndsAt && subscription.status === 'trialing' ? (
              <span className="text-sm text-text-muted">
                Trial ends {formatDateTime(subscription.trialEndsAt)}
              </span>
            ) : null}
          </div>
          {subscription ? (
            <Button variant="secondary" size="sm" onClick={() => setEditing({ type: 'plan' })}>
              Change plan
            </Button>
          ) : null}
        </div>
        <dl className="mt-4 grid grid-cols-3 gap-3 border-t border-border pt-4">
          {facts.map(([label, value]) => (
            <div key={label} className="flex flex-col justify-between">
              <dt className="text-sm text-text-muted">{label}</dt>
              <dd className="font-display text-2xl font-bold">{value}</dd>
            </div>
          ))}
        </dl>
      </Card>

      {groupByCategory(data.features).map(([category, items]) => (
        <Section key={category} title={humanize(category)}>
          {items.map((feature) => {
            const { effective } = feature;
            const globalOff = effective.source === 'global_off';
            return (
              <Row key={feature.key} title={feature.name} detail={describeOverride(feature)}>
                <span className="text-sm text-text-muted">{SOURCES[effective.source]}</span>
                <Badge
                  variant={
                    globalOff
                      ? 'danger'
                      : feature.kind === 'limit'
                        ? 'info'
                        : effective.enabled
                          ? 'success'
                          : 'neutral'
                  }
                >
                  {globalOff && feature.kind === 'limit'
                    ? '0'
                    : formatSetting(feature.kind, effective.enabled, effective.limit)}
                </Badge>
                <Button
                  variant="secondary"
                  size="sm"
                  aria-label={`Override ${feature.name}`}
                  onClick={() => setEditing({ type: 'override', feature })}
                >
                  Override
                </Button>
                {feature.override ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Remove ${feature.name} override`}
                    onClick={() => setEditing({ type: 'remove', feature })}
                  >
                    Remove
                  </Button>
                ) : null}
              </Row>
            );
          })}
        </Section>
      ))}

      {editing?.type === 'status' ? <StatusDialog detail={data} {...dialog} /> : null}
      {editing?.type === 'plan' ? (
        <PlanDialog currentId={subscription?.plan?.id} {...dialog} />
      ) : null}
      {editing?.type === 'override' ? (
        <OverrideDialog feature={editing.feature} {...dialog} />
      ) : null}
      {editing?.type === 'remove' ? <RemoveDialog feature={editing.feature} {...dialog} /> : null}
    </>
  );
}
