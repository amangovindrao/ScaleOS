import { Alert, Badge, Card, ThemeToggle, type BadgeVariant } from '@scaleon/ui';
import type { HealthResponse, ReadinessResponse, SystemInfoResponse } from '@scaleon/types';

export const dynamic = 'force-dynamic';

const API_INTERNAL_URL = (process.env.API_INTERNAL_URL ?? 'http://localhost:3001').replace(
  /\/$/,
  '',
);

interface PlatformSnapshot {
  health: HealthResponse | null;
  readiness: ReadinessResponse | null;
  info: SystemInfoResponse | null;
}

async function fetchJson<T>(path: string): Promise<T | null> {
  try {
    const response = await fetch(`${API_INTERNAL_URL}${path}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok && response.status !== 503) {
      return null;
    }
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

async function loadSnapshot(): Promise<PlatformSnapshot> {
  const [health, readiness, info] = await Promise.all([
    fetchJson<HealthResponse>('/healthz'),
    fetchJson<ReadinessResponse>('/readyz'),
    fetchJson<SystemInfoResponse>('/api/v1/system/info'),
  ]);
  return { health, readiness, info };
}

function readinessBadge(readiness: ReadinessResponse | null): {
  variant: BadgeVariant;
  label: string;
} {
  if (!readiness) {
    return { variant: 'danger', label: 'Unavailable' };
  }
  return readiness.status === 'ok'
    ? { variant: 'success', label: 'Ready' }
    : { variant: 'warning', label: 'Degraded' };
}

export default async function HomePage() {
  const snapshot = await loadSnapshot();
  const apiReachable = snapshot.info !== null || snapshot.readiness !== null;
  const overall = readinessBadge(snapshot.readiness);
  const database = snapshot.readiness?.checks.database;
  const queue = snapshot.readiness?.checks.queue;

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-5xl flex-col gap-8 px-4 py-8 sm:px-6 lg:px-8">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-medium text-primary">Agency Operating System</p>
          <h1 className="text-2xl font-semibold tracking-tight text-text sm:text-3xl">
            {snapshot.info?.productName ?? 'ScaleOn OS'}
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-text-muted">
            One workspace for clients, projects, marketing, people, finance and AI — built as a
            multi-tenant platform from day one.
          </p>
        </div>
        <ThemeToggle />
      </header>

      <main className="flex flex-col gap-6">
        {!apiReachable ? (
          <Alert variant="danger" title="API unreachable">
            The web app could not reach the API at{' '}
            <code className="font-mono">{API_INTERNAL_URL}</code>. Start it with{' '}
            <code className="font-mono">pnpm dev:api</code> and reload this page.
          </Alert>
        ) : null}

        {snapshot.readiness?.status === 'unavailable' ? (
          <Alert variant="warning" title="Platform degraded">
            The API is running but its readiness check failed. Review the database status below.
          </Alert>
        ) : null}

        <section className="grid gap-4 md:grid-cols-3" aria-label="Platform status">
          <Card
            header={
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-sm font-semibold text-text">Release</h2>
                <Badge variant={apiReachable ? 'success' : 'danger'}>
                  {apiReachable ? 'API online' : 'API offline'}
                </Badge>
              </div>
            }
          >
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-text-muted">Release</dt>
                <dd className="font-medium text-text">{snapshot.info?.release ?? '—'}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-text-muted">API version</dt>
                <dd className="font-medium text-text">{snapshot.info?.apiVersion ?? '—'}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-text-muted">Environment</dt>
                <dd className="font-medium text-text">{snapshot.info?.environment ?? '—'}</dd>
              </div>
            </dl>
          </Card>

          <Card
            header={
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-sm font-semibold text-text">Readiness</h2>
                <Badge variant={overall.variant}>{overall.label}</Badge>
              </div>
            }
          >
            <dl className="space-y-2 text-sm">
              <div className="flex items-center justify-between gap-4">
                <dt className="text-text-muted">Database</dt>
                <dd>
                  {database ? (
                    <Badge variant={database.status === 'up' ? 'success' : 'danger'}>
                      {database.status}
                      {typeof database.latencyMs === 'number' ? ` · ${database.latencyMs} ms` : ''}
                    </Badge>
                  ) : (
                    <Badge variant="neutral">unknown</Badge>
                  )}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-text-muted">Queue (Redis)</dt>
                <dd>
                  {queue ? (
                    <Badge variant={queue.status === 'configured' ? 'success' : 'neutral'}>
                      {queue.status.replace('_', ' ')}
                    </Badge>
                  ) : (
                    <Badge variant="neutral">unknown</Badge>
                  )}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-text-muted">API uptime</dt>
                <dd className="font-medium text-text">
                  {typeof snapshot.health?.uptimeSeconds === 'number'
                    ? `${snapshot.health.uptimeSeconds}s`
                    : '—'}
                </dd>
              </div>
            </dl>
          </Card>

          <Card header={<h2 className="text-sm font-semibold text-text">Workspace defaults</h2>}>
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-text-muted">Locale</dt>
                <dd className="font-medium text-text">{snapshot.info?.defaults.locale ?? '—'}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-text-muted">Timezone</dt>
                <dd className="font-medium text-text">{snapshot.info?.defaults.timezone ?? '—'}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-text-muted">Currency</dt>
                <dd className="font-medium text-text">{snapshot.info?.defaults.currency ?? '—'}</dd>
              </div>
            </dl>
          </Card>
        </section>

        <Card header={<h2 className="text-sm font-semibold text-text">What is in this build</h2>}>
          <p className="text-sm text-text-muted">
            This foundation release ships the platform core: multi-tenant database with row-level
            security, the permission catalog and built-in roles, the REST API with health and system
            endpoints, a background worker, and this web shell. Authentication, organizations and
            the business modules (CRM, delivery, marketing, HR, finance, communication, analytics
            and AI) are delivered in later phases following the roadmap in{' '}
            <code className="font-mono text-xs text-text">docs/IMPLEMENTATION_ROADMAP.md</code>.
          </p>
        </Card>
      </main>

      <footer className="mt-auto border-t border-border pt-4 text-xs text-text-subtle">
        {snapshot.info?.productName ?? 'ScaleOn OS'} · Foundation build ·{' '}
        {snapshot.info?.capabilities.queueConfigured ? 'queue configured' : 'queue not configured'}
      </footer>
    </div>
  );
}
