import { ComingSoon } from '@/components/ComingSoon';

export default function Page() {
  return (
    <ComingSoon
      title="Money"
      icon="money"
      summary="Send invoices, record payments and see who owes you."
      points={[
        'Create and send invoices',
        'Record payments and send reminders',
        'See what is due and overdue at a glance',
      ]}
      next={{ href: '/today', label: 'See your money path' }}
    />
  );
}
