'use client';

import { useState } from 'react';
import { Badge, Button, Card } from '@scaleos/ui';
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
} from '@/components/ui';
import { api } from '@/lib/api';
import { formatSetting, groupByCategory, humanize, parseLimit } from '@/lib/format';
import { useAction, useResource } from '@/lib/hooks';
import type { Plan, PlanFeature } from '@/lib/types';

function PlanFeatureDialog({
  plan,
  feature,
  onClose,
  onSaved,
}: {
  plan: Plan;
  feature: PlanFeature;
  onClose: () => void;
  onSaved: () => void;
}) {
  const isLimit = feature.kind === 'limit';
  const [limit, setLimit] = useState(feature.limitValue === null ? '' : String(feature.limitValue));
  const [reason, setReason] = useState('');
  const { busy, error, setError, run } = useAction();

  async function save() {
    const limitValue = parseLimit(limit);
    if (isLimit && limitValue === undefined) {
      setError('Enter a whole number, or leave the limit empty.');
      return;
    }
    const ok = await run(async () => {
      await api(`/plans/${plan.id}/features/${feature.key}`, {
        method: 'PUT',
        body: {
          ...(isLimit ? { limitValue } : { enabled: !feature.enabled }),
          ...(reason.trim() ? { reason } : {}),
        },
      });
    });
    if (ok) onSaved();
  }

  const verb = feature.enabled ? 'Turn off' : 'Turn on';
  return (
    <Dialog
      title={
        isLimit ? `${feature.name} on ${plan.name}` : `${verb} ${feature.name} on ${plan.name}?`
      }
      confirmLabel={isLimit ? 'Save limit' : verb}
      danger={!isLimit && feature.enabled}
      busy={busy}
      error={error}
      onConfirm={() => void save()}
      onClose={onClose}
    >
      <p className="text-text-muted">
        Applies to {plan.workspaces} {plan.workspaces === 1 ? 'workspace' : 'workspaces'} on this
        plan. Workspace overrides still win.
      </p>
      {isLimit ? <LimitInput value={limit} onChange={setLimit} /> : null}
      <ReasonInput value={reason} onChange={setReason} />
    </Dialog>
  );
}

export default function PlansPage() {
  const { data, error, loading, reload } = useResource<{ items: Plan[] }>('/plans');
  const [selected, setSelected] = useState('');
  const [editing, setEditing] = useState<PlanFeature | null>(null);
  const plans = data?.items ?? [];
  const plan = plans.find((item) => item.id === selected) ?? plans[0];

  return (
    <>
      <PageHeader title="Plans" description="Choose what each plan includes and its limits." />
      {loading ? <Loading /> : null}
      {error ? <LoadError message={error} onRetry={reload} /> : null}
      {data && !plan ? <Card>No plans exist yet. Run the database seed.</Card> : null}
      {plan ? (
        <>
          <Card>
            <div className="grid gap-4 sm:grid-cols-[18rem_1fr] sm:items-end">
              <Select label="Plan" value={plan.id} onChange={setSelected}>
                {plans.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                    {item.isActive ? '' : ' (hidden)'}
                  </option>
                ))}
              </Select>
              <div className="flex flex-wrap gap-2 sm:pb-2">
                <Badge>{humanize(plan.audience)}</Badge>
                <Badge variant="info">
                  {plan.workspaces} {plan.workspaces === 1 ? 'workspace' : 'workspaces'}
                </Badge>
                <Badge>
                  {plan.currency} {plan.priceMonthly} / month
                </Badge>
              </div>
            </div>
            {plan.description ? (
              <p className="mt-3 text-sm text-text-muted">{plan.description}</p>
            ) : null}
          </Card>
          {groupByCategory(plan.features).map(([category, items]) => (
            <Section key={category} title={humanize(category)}>
              {items.map((feature) => {
                const action =
                  feature.kind === 'limit' ? 'Edit' : feature.enabled ? 'Turn off' : 'Turn on';
                return (
                  <Row key={feature.key} title={feature.name} detail={feature.key}>
                    {feature.globalEnabled ? null : <Badge variant="danger">Off everywhere</Badge>}
                    <Badge
                      variant={
                        feature.kind === 'limit' ? 'info' : feature.enabled ? 'success' : 'neutral'
                      }
                    >
                      {formatSetting(feature.kind, feature.enabled, feature.limitValue)}
                    </Badge>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!feature.configured}
                      title={feature.configured ? undefined : 'Run the database seed to add this'}
                      aria-label={`${action} ${feature.name}`}
                      onClick={() => setEditing(feature)}
                    >
                      {action}
                    </Button>
                  </Row>
                );
              })}
            </Section>
          ))}
          {editing ? (
            <PlanFeatureDialog
              plan={plan}
              feature={editing}
              onClose={() => setEditing(null)}
              onSaved={() => {
                setEditing(null);
                reload();
              }}
            />
          ) : null}
        </>
      ) : null}
    </>
  );
}
