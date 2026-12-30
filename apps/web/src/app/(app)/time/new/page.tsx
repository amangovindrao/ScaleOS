'use client';

import { useSearchParams } from 'next/navigation';
import { useAccess } from '@/components/flow/access';
import { Gate } from '@/components/flow/kit';
import { TimeForm } from '@/components/flow/TimeForm';
import { PageHeader } from '@/components/ui';

const BACK = { href: '/time', label: 'All time' };

export default function NewTimePage() {
  const params = useSearchParams();
  const { may } = useAccess();
  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader title="Log time" back={BACK} />
      {may('time', 'delivery.time.create') ? (
        <TimeForm projectId={params.get('projectId') ?? undefined} />
      ) : (
        <Gate
          area="time"
          permission="delivery.time.create"
          what="logging time"
          title="Log time"
          back={BACK}
        >
          {null}
        </Gate>
      )}
    </div>
  );
}
