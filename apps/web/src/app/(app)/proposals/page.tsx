import { ComingSoon } from '@/components/ComingSoon';

export default function Page() {
  return (
    <ComingSoon
      title="Proposals"
      icon="proposals"
      summary="Send a clear price for new work and see who said yes."
      points={[
        'Build a proposal from your services in a few clicks',
        'Send it as a link your client can sign',
        'See when it was opened and follow up',
      ]}
      next={{ href: '/clients', label: 'Go to clients' }}
    />
  );
}
