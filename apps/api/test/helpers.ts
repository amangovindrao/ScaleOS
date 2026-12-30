import '../src/load-env';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import {
  asPlatformClient,
  createPrismaClient,
  type DatabaseClient,
  type PlatformClient,
} from '@scaleos/database';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { APP_LOGGER, type AppLogger } from '../src/common/logger';
import { APP_CONFIG, type AppConfig } from '../src/config/app-config';

/**
 * Security suites need the separate logins from scripts/test-db.mjs. Run them with:
 *   node scripts/test-db.mjs run -- pnpm --filter @scaleos/api test
 */
export const securityDbReady = Boolean(
  process.env.TEST_DATABASE_URL &&
  process.env.DATABASE_URL_APP &&
  process.env.DATABASE_URL_PLATFORM,
);

export const TEST_PASSWORD = 'Str0ng-Passw0rd!';

export type Agent = ReturnType<typeof request.agent>;

export interface TestApp {
  app: NestExpressApplication;
  /** Owner login (bypass member). Use only to arrange data or inspect the database. */
  owner: DatabaseClient & PlatformClient;
  /** App login: what API requests run as. */
  appDb: DatabaseClient;
  agent: () => Agent;
  close: () => Promise<void>;
}

export async function bootTestApp(): Promise<TestApp> {
  process.env.AUTH_DEV_RETURN_TOKENS = 'true';
  process.env.AUTH_COOKIE_SECURE = 'false';
  process.env.EMAIL_PROVIDER = '';
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  // Same bootstrap as main.ts (Helmet, CORS, body limits, prefix), so tests see production behaviour.
  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false, bodyParser: false });
  configureApp(app, app.get<AppConfig>(APP_CONFIG), app.get<AppLogger>(APP_LOGGER));
  await app.init();
  const owner = asPlatformClient(
    createPrismaClient({ connectionString: process.env.TEST_DATABASE_URL as string }),
  );
  const appDb = createPrismaClient({ connectionString: process.env.DATABASE_URL_APP as string });
  return {
    app,
    owner,
    appDb,
    agent: () => request.agent(app.getHttpServer()),
    close: async () => {
      await app.close();
      await owner.$disconnect();
      await appDb.$disconnect();
    },
  };
}

/** Reads the session's CSRF token and sends it on every later request, as the web app does. */
export async function syncCsrf(agent: {
  get: (url: string) => PromiseLike<{ body?: { csrfToken?: unknown } }>;
}): Promise<string | null> {
  const me = await agent.get('/api/v1/auth/me');
  const token = typeof me.body?.csrfToken === 'string' ? me.body.csrfToken : null;
  if (token) (agent as unknown as { set: (field: string, value: string) => void }).set('x-csrf-token', token);
  return token;
}

export function uniqueSuffix(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

/** Finds the id in a create response, whatever key it is wrapped in. */
export function idOf(body: unknown): string {
  if (body && typeof body === 'object') {
    const record = body as Record<string, unknown>;
    if (typeof record.id === 'string') return record.id;
    for (const value of Object.values(record)) {
      if (
        value &&
        typeof value === 'object' &&
        typeof (value as Record<string, unknown>).id === 'string'
      ) {
        return (value as Record<string, unknown>).id as string;
      }
    }
  }
  throw new Error(`No id in response: ${JSON.stringify(body).slice(0, 300)}`);
}

export interface Workspace {
  agent: Agent;
  email: string;
  userId: string;
  organizationId: string;
}

/** Registers a fictional user and creates a workspace. Never uses real customer data. */
export async function createWorkspace(
  t: TestApp,
  label: string,
  workspaceType?: 'freelancer' | 'agency',
): Promise<Workspace> {
  const agent = t.agent();
  const email = `${label}-${uniqueSuffix()}@scaleos.test`;
  const registered = await agent
    .post('/api/v1/auth/register')
    .send({ firstName: label, lastName: 'Tester', email, password: TEST_PASSWORD });
  if (![200, 201].includes(registered.status))
    throw new Error(`register failed: ${registered.status} ${JSON.stringify(registered.body)}`);
  await syncCsrf(agent);
  const created = await agent
    .post('/api/v1/organizations')
    .send({
      name: `${label} Workspace ${uniqueSuffix()}`,
      ...(workspaceType ? { workspaceType } : {}),
    });
  if (![200, 201].includes(created.status))
    throw new Error(`create org failed: ${created.status} ${JSON.stringify(created.body)}`);
  const me = await agent.get('/api/v1/auth/me');
  return { agent, email, userId: me.body.user.id, organizationId: me.body.activeOrganizationId };
}
