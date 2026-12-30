'use client';

import { useState } from 'react';
import { Badge, Button } from '@scaleos/ui';
import { Dialog, LoadError, Loading, PageHeader, ReasonInput, Row, Section } from '@/components/ui';
import { api } from '@/lib/api';
import { formatDateTime, groupByCategory, humanize } from '@/lib/format';
import { useAction, useResource } from '@/lib/hooks';
import type { Feature } from '@/lib/types';

function GlobalDialog({
  feature,
  onClose,
  onSaved,
}: {
  feature: Feature;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [reason, setReason] = useState('');
  const { busy, error, run } = useAction();
  const turningOff = feature.globalEnabled;

  async function save() {
    const ok = await run(async () => {
      await api(`/features/${feature.key}/global`, {
        method: 'PUT',
        body: { enabled: !turningOff, reason },
      });
    });
    if (ok) onSaved();
  }

  const effect =
    feature.kind === 'limit'
      ? 'This limit becomes 0 in every workspace, so nobody can add more.'
      : 'Every workspace loses access, including those with an override. No data is deleted.';

  return (
    <Dialog
      title={`${turningOff ? 'Turn off' : 'Turn on'} ${feature.name} everywhere?`}
      confirmLabel={turningOff ? 'Turn off everywhere' : 'Turn on'}
      danger={turningOff}
      busy={busy}
      error={error}
      onConfirm={() => void save()}
      onClose={onClose}
    >
      <p className="text-text-muted">
        {turningOff ? effect : 'Plans and workspace overrides decide access again.'}
      </p>
      <ReasonInput value={reason} onChange={setReason} required />
    </Dialog>
  );
}

export default function FeaturesPage() {
  const { data, error, loading, reload } = useResource<{ items: Feature[] }>('/features');
  const [editing, setEditing] = useState<Feature | null>(null);
  const off = data?.items.filter((item) => !item.globalEnabled).length ?? 0;

  return (
    <>
      <PageHeader
        title="Features"
        description={
          off > 0
            ? `${off} switched off for every workspace.`
            : 'Global switches. Turning one off here overrides every plan and workspace.'
        }
      />
      {loading ? <Loading /> : null}
      {error ? <LoadError message={error} onRetry={reload} /> : null}
      {groupByCategory(data?.items ?? []).map(([category, items]) => (
        <Section key={category} title={humanize(category)}>
          {items.map((feature) => (
            <Row
              key={feature.key}
              title={feature.name}
              detail={
                <>
                  {feature.description}
                  {feature.globalChangedAt ? (
                    <span className="block text-xs text-text-subtle">
                      Changed {formatDateTime(feature.globalChangedAt)}
                      {feature.globalChangeReason ? `: ${feature.globalChangeReason}` : ''}
                    </span>
                  ) : null}
                </>
              }
            >
              <Badge variant={feature.globalEnabled ? 'success' : 'danger'}>
                {feature.globalEnabled ? 'Available' : 'Off everywhere'}
              </Badge>
              <Button
                variant="secondary"
                size="sm"
                aria-label={`${feature.globalEnabled ? 'Turn off' : 'Turn on'} ${feature.name}`}
                onClick={() => setEditing(feature)}
              >
                {feature.globalEnabled ? 'Turn off' : 'Turn on'}
              </Button>
            </Row>
          ))}
        </Section>
      ))}
      {editing ? (
        <GlobalDialog
          feature={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      ) : null}
    </>
  );
}
