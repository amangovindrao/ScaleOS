import { EmptyState, PageHeader } from '@/components/ui';

export default function PaidPage() {
  return (
    <main className="mx-auto max-w-lg space-y-6 px-4 py-16">
      <PageHeader title="Thanks" />
      <EmptyState
        icon="check"
        title="You can close this page"
        description="If a payment went through, it will show on the invoice shortly."
      />
    </main>
  );
}
