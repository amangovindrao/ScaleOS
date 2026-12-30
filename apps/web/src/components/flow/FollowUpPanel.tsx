'use client';

import { useEffect, useState } from 'react';
import { Button } from '@scaleos/ui';
import { api, describeError } from '@/lib/api';
import { patch } from '@/lib/flow';
import type { MemberView, Paginated } from '@/lib/types';
import { Field, selectClass } from '@/components/ui';

interface Stage {
  id: string;
  name: string;
}

export function FollowUpPanel({
  kind,
  id,
  assignedToUserId,
  nextFollowUpAt,
  note,
  stageId,
  status,
  canEdit,
  onSaved,
}: {
  kind: 'lead' | 'client';
  id: string;
  assignedToUserId?: string | null;
  nextFollowUpAt?: string | null;
  note?: string | null;
  stageId?: string | null;
  status?: string | null;
  canEdit: boolean;
  onSaved?: () => void;
}) {
  const [members, setMembers] = useState<MemberView[]>([]);
  const [stages, setStages] = useState<Stage[]>([]);
  const [assignee, setAssignee] = useState(assignedToUserId ?? '');
  const [when, setWhen] = useState(nextFollowUpAt ? nextFollowUpAt.slice(0, 16) : '');
  const [followNote, setFollowNote] = useState(note ?? '');
  const [stage, setStage] = useState(stageId ?? '');
  const [clientStatus, setClientStatus] = useState(status ?? 'active');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api<Paginated<MemberView>>('/organizations/current/members?pageSize=100&status=active')
      .then((page) => setMembers(page.items))
      .catch(() => undefined);
    if (kind === 'lead') {
      void api<Stage[] | { items: Stage[] }>('/crm/pipeline/stages')
        .then((data) => setStages(Array.isArray(data) ? data : data.items))
        .catch(() => undefined);
    }
  }, [kind]);

  if (!canEdit) {
    return (
      <section className="glass-panel rounded-2xl p-4">
        <h2 className="font-semibold">Follow-up</h2>
        <p className="mt-2 text-sm text-text-muted">
          {nextFollowUpAt ? `Next connect ${new Date(nextFollowUpAt).toLocaleString()}` : 'No connect time set.'}
        </p>
        {note ? <p className="mt-1 text-sm">{note}</p> : null}
      </section>
    );
  }

  return (
    <section className="glass-panel rounded-2xl p-4">
      <h2 className="font-semibold">Assign and next connect</h2>
      <form
        className="mt-3 grid gap-3 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          setBusy(true);
          setError(null);
          const body =
            kind === 'lead'
              ? {
                  assignedToUserId: assignee || null,
                  nextFollowUpAt: when ? new Date(when).toISOString() : null,
                  notes: followNote || null,
                  ...(stage ? { stageId: stage } : {}),
                }
              : {
                  assignedToUserId: assignee || null,
                  nextFollowUpAt: when ? new Date(when).toISOString() : null,
                  followUpNote: followNote || null,
                  status: clientStatus,
                };
          void patch(kind === 'lead' ? `/crm/leads/${id}` : `/clients/${id}`, body)
            .then(() => onSaved?.())
            .catch((err: unknown) => setError(describeError(err)))
            .finally(() => setBusy(false));
        }}
      >
        <Field label="Assign employee or intern">
          <select className={selectClass} value={assignee} onChange={(event) => setAssignee(event.target.value)}>
            <option value="">Unassigned — owner gets the Brad reminder</option>
            {members.map((member) => (
              <option key={member.userId} value={member.userId}>
                {member.firstName} {member.lastName}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Next connect">
          <input
            className="h-10 w-full rounded-md border border-border-strong px-3 text-sm"
            type="datetime-local"
            value={when}
            onChange={(event) => setWhen(event.target.value)}
          />
        </Field>
        {kind === 'lead' ? (
          <Field label="Status">
            <select className={selectClass} value={stage} onChange={(event) => setStage(event.target.value)}>
              <option value="">Keep current status</option>
              {stages.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <Field label="Status">
            <select
              className={selectClass}
              value={clientStatus}
              onChange={(event) => setClientStatus(event.target.value)}
            >
              {['onboarding', 'active', 'inactive', 'paused', 'completed'].map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Connect note">
          <input
            className="h-10 w-full rounded-md border border-border-strong px-3 text-sm"
            value={followNote}
            onChange={(event) => setFollowNote(event.target.value)}
          />
        </Field>
        {error ? <p className="text-sm text-danger sm:col-span-2">{error}</p> : null}
        <div className="sm:col-span-2">
          <Button type="submit" loading={busy}>
            Save follow-up
          </Button>
        </div>
      </form>
    </section>
  );
}
