import { ComingSoon } from '@/components/ComingSoon';

export default function Page() {
  return (
    <ComingSoon
      title="Client Hub"
      icon="hub"
      summary="A private page where each client sees their work, files and invoices."
      points={[
        'Invite a client with one link',
        'Share files and progress updates',
        'Let clients approve work and pay invoices',
      ]}
      next={{ href: '/clients', label: 'Go to clients' }}
    />
  );
}
