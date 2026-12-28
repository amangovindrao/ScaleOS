import { ComingSoon } from '@/components/ComingSoon';

export default function Page() {
  return (
    <ComingSoon
      title="Time"
      icon="time"
      summary="Log the hours you work and turn them into invoices."
      points={[
        'Start and stop a timer',
        'Log hours against a client or project',
        'Add logged hours to an invoice',
      ]}
      next={{ href: '/today', label: 'Back to Today' }}
    />
  );
}
