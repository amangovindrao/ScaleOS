import { ComingSoon } from '@/components/ComingSoon';

export default function Page() {
  return (
    <ComingSoon
      title="Projects"
      icon="projects"
      summary="Keep each piece of client work, its tasks and deadlines in one place."
      points={[
        'Turn a signed proposal into a project',
        'Track tasks and due dates',
        'Share progress with your client',
      ]}
      next={{ href: '/clients', label: 'Go to clients' }}
    />
  );
}
