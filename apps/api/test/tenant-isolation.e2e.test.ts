import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  asPlatformClient,
  createPrismaClient,
  withPlatformAccess,
  type DatabaseClient,
  type TenantTransaction,
} from '@scaleos/database';
import {
  bootTestApp,
  createWorkspace,
  idOf,
  securityDbReady,
  syncCsrf,
  type TestApp,
  type Workspace,
} from './helpers';

/**
 * Proves one workspace cannot read or change another's data, at two layers:
 *  1. Database: every table with row-level security, queried as the app login (what the API uses).
 *  2. API: workspace B uses workspace A's real ids on read, change, delete, list and link routes.
 */
const suite = securityDbReady ? describe : describe.skip;

interface TenantTable {
  name: string;
  column: string;
}

class Rollback extends Error {}

suite('Tenant isolation', () => {
  let t: TestApp;
  let platformDb: DatabaseClient;
  let a: Workspace;
  let b: Workspace;
  let tables: TenantTable[] = [];
  const ids: Record<'a' | 'b', Record<string, string>> = { a: {}, b: {} };

  async function asApp<T>(
    organizationId: string | null,
    fn: (tx: TenantTransaction) => Promise<T>,
    options: { bypass?: boolean; rollback?: boolean } = {},
  ): Promise<T> {
    let result: T | undefined;
    try {
      await t.appDb.$transaction(async (tx) => {
        if (organizationId)
          await tx.$executeRaw`SELECT set_config('app.current_org_id', ${organizationId}, true)`;
        if (options.bypass) await tx.$executeRaw`SELECT set_config('app.bypass_rls', 'on', true)`;
        result = await fn(tx);
        if (options.rollback) throw new Rollback();
      });
    } catch (error) {
      if (!(error instanceof Rollback)) throw error;
    }
    return result as T;
  }

  /** Reads as the owner login with the bypass on (test arrangement and inspection only). */
  function ownerQuery<T>(strings: TemplateStringsArray, ...values: unknown[]): Promise<T> {
    return withPlatformAccess(t.owner, (tx) => tx.$queryRaw<T>(strings, ...values));
  }

  async function countWhere(
    tx: TenantTransaction,
    table: TenantTable,
    organizationId: string,
  ): Promise<number> {
    const rows = await tx.$queryRawUnsafe<Array<{ n: bigint }>>(
      `SELECT count(*)::bigint AS n FROM "${table.name}" WHERE "${table.column}" = $1::uuid`,
      organizationId,
    );
    return Number(rows[0]?.n ?? 0);
  }

  async function seed(ws: Workspace, key: 'a' | 'b') {
    const label = key === 'a' ? 'Alpha' : 'Bravo';
    const mine = ids[key];
    const department = await ws.agent.post('/api/v1/departments').send({ name: `${label} Design` });
    mine.department = idOf(department.body);
    const team = await ws.agent
      .post('/api/v1/teams')
      .send({ name: `${label} Team`, departmentId: mine.department });
    mine.team = idOf(team.body);
    const lead = await ws.agent
      .post('/api/v1/crm/leads')
      .send({ name: `${label} Lead`, email: `lead-${key}@example.test` });
    mine.lead = idOf(lead.body);
    const project = await ws.agent.post('/api/v1/projects').send({ name: `${label} Project` });
    mine.project = idOf(project.body);
    const task = await ws.agent
      .post('/api/v1/tasks')
      .send({ title: `${label} Task`, projectId: mine.project });
    mine.task = idOf(task.body);
    const time = await ws.agent
      .post('/api/v1/time-entries')
      .send({ projectId: mine.project, durationMinutes: 45 });
    mine.timeEntry = idOf(time.body);
    // No clients API exists yet (Part A step 8), so the client row is arranged as the owner login.
    mine.client = randomUUID();
    await withPlatformAccess(
      t.owner,
      (tx) =>
        tx.$executeRaw`INSERT INTO clients (id, organization_id, name, updated_at) VALUES (${mine.client}::uuid, ${ws.organizationId}::uuid, ${`${label} Client`}, now())`,
    );
    const invoice = await ws.agent.post('/api/v1/finance/invoices').send({
      clientId: mine.client,
      lines: [{ description: `${label} design work`, quantity: 1, unitPrice: 1000 }],
    });
    mine.invoice = idOf(invoice.body);
  }

  beforeAll(async () => {
    t = await bootTestApp();
    platformDb = asPlatformClient(
      createPrismaClient({ connectionString: process.env.DATABASE_URL_PLATFORM as string }),
    );
    a = await createWorkspace(t, 'alpha');
    b = await createWorkspace(t, 'bravo');
    await seed(a, 'a');
    await seed(b, 'b');

    const policies = await ownerQuery<Array<{ tablename: string; qual: string }>>`
      SELECT tablename, qual FROM pg_policies
      WHERE schemaname = 'public' AND permissive = 'PERMISSIVE' AND qual LIKE '%app.current_org_id%'`;
    tables = policies.map((policy) => {
      const match = /\(?"?(\w+)"? = \(?NULLIF\(current_setting\('app\.current_org_id'/.exec(
        policy.qual,
      );
      if (!match)
        throw new Error(`Cannot read tenant column for ${policy.tablename}: ${policy.qual}`);
      return { name: policy.tablename, column: match[1]! };
    });
  }, 120_000);

  afterAll(async () => {
    await platformDb?.$disconnect();
    await t?.close();
  });

  describe('database layer (app login)', () => {
    it('every table with an organization_id column has forced row-level security', async () => {
      const unprotected = await ownerQuery<Array<{ relname: string }>>`
        SELECT c.relname FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r'
          AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity)
          AND EXISTS (SELECT 1 FROM information_schema.columns col
                      WHERE col.table_schema = 'public' AND col.table_name = c.relname AND col.column_name = 'organization_id')`;
      expect(unprotected.map((row) => row.relname)).toEqual([]);
      expect(tables.length).toBeGreaterThanOrEqual(149);
    });

    it('the app login is not a superuser, cannot bypass RLS and owns no tables', async () => {
      const [role] = await t.appDb.$queryRaw<
        Array<{ rolsuper: boolean; rolbypassrls: boolean; rolcreaterole: boolean }>
      >`
        SELECT rolsuper, rolbypassrls, rolcreaterole FROM pg_roles WHERE rolname = current_user`;
      expect(role).toEqual({ rolsuper: false, rolbypassrls: false, rolcreaterole: false });
      const owned = await t.appDb.$queryRaw<Array<{ n: bigint }>>`
        SELECT count(*)::bigint AS n FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
        WHERE ns.nspname = 'public' AND pg_get_userbyid(c.relowner) = current_user`;
      expect(Number(owned[0]!.n)).toBe(0);
    });

    it('the test data really exists in many tables for both workspaces', async () => {
      let populated = 0;
      for (const table of tables) {
        const rows = await withPlatformAccess(t.owner, (tx) =>
          tx.$queryRawUnsafe<Array<{ n: bigint }>>(
            `SELECT count(*)::bigint AS n FROM "${table.name}" WHERE "${table.column}" = $1::uuid`,
            a.organizationId,
          ),
        );
        if (Number(rows[0]!.n) > 0) populated += 1;
      }
      expect(populated).toBeGreaterThanOrEqual(15);
    });

    it("in workspace B's context, no table shows any of A's rows", async () => {
      const leaks: string[] = [];
      for (const table of tables) {
        const visible = await asApp(b.organizationId, (tx) =>
          countWhere(tx, table, a.organizationId),
        );
        if (visible > 0) leaks.push(`${table.name}: ${visible}`);
      }
      expect(leaks).toEqual([]);
    });

    it("in workspace B's context, A's rows cannot be updated or deleted", async () => {
      const changed: string[] = [];
      for (const table of tables) {
        const counts = await asApp(
          b.organizationId,
          async (tx) => {
            const updated = await tx.$executeRawUnsafe(
              `UPDATE "${table.name}" SET "${table.column}" = "${table.column}" WHERE "${table.column}" = $1::uuid`,
              a.organizationId,
            );
            const deleted =
              table.name === 'audit_events'
                ? 0
                : await tx.$executeRawUnsafe(
                    `DELETE FROM "${table.name}" WHERE "${table.column}" = $1::uuid`,
                    a.organizationId,
                  );
            return { updated, deleted };
          },
          { rollback: true },
        ).catch((error: unknown) => ({ error: String(error) }));
        if ('updated' in counts && (counts.updated > 0 || counts.deleted > 0)) {
          changed.push(`${table.name}: ${counts.updated} updated, ${counts.deleted} deleted`);
        }
      }
      expect(changed).toEqual([]);
    });

    it('rows cannot be moved into another workspace (WITH CHECK)', async () => {
      const moved: string[] = [];
      let attempted = 0;
      for (const table of tables) {
        if (table.column === 'id' || table.name === 'audit_events') continue;
        const own = await asApp(b.organizationId, (tx) => countWhere(tx, table, b.organizationId));
        if (own === 0) continue;
        attempted += 1;
        const outcome = await asApp(
          b.organizationId,
          (tx) =>
            tx.$executeRawUnsafe(
              `UPDATE "${table.name}" SET "${table.column}" = $1::uuid WHERE "${table.column}" = $2::uuid`,
              a.organizationId,
              b.organizationId,
            ),
          { rollback: true },
        ).then(
          (count) => ({ ok: true as const, count }),
          (error: unknown) => ({ ok: false as const, message: String(error) }),
        );
        // Billing tables refuse every write from the app login by matching no rows.
        const readOnly = ['organization_subscriptions', 'organization_feature_entitlements'];
        if (outcome.ok && outcome.count === 0 && readOnly.includes(table.name)) continue;
        if (outcome.ok) moved.push(`${table.name}: ${outcome.count} rows moved`);
        else
          expect(outcome.message).toMatch(
            /row-level security|violates|foreign key|append-only|not allowed/i,
          );
      }
      expect(attempted).toBeGreaterThanOrEqual(10);
      expect(moved).toEqual([]);
    });

    it('without a workspace context the app login sees nothing', async () => {
      const visible: string[] = [];
      for (const table of tables) {
        const rows = await asApp(null, (tx) =>
          tx.$queryRawUnsafe<Array<{ n: bigint }>>(
            `SELECT count(*)::bigint AS n FROM "${table.name}"`,
          ),
        );
        if (Number(rows[0]!.n) > 0) visible.push(table.name);
      }
      expect(visible).toEqual([]);
    });

    it('setting app.bypass_rls does nothing for the app login', async () => {
      const leaks: string[] = [];
      for (const table of tables) {
        const visible = await asApp(
          b.organizationId,
          (tx) => countWhere(tx, table, a.organizationId),
          { bypass: true },
        );
        if (visible > 0) leaks.push(table.name);
      }
      expect(leaks).toEqual([]);
    });

    it('positive control: the platform login can bypass when it must', async () => {
      const rows = await platformDb.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.bypass_rls', 'on', true)`;
        return tx.$queryRaw<
          Array<{ n: bigint }>
        >`SELECT count(*)::bigint AS n FROM departments WHERE organization_id = ${a.organizationId}::uuid`;
      });
      expect(Number(rows[0]!.n)).toBe(1);
    });

    it('the app login cannot weaken the database', async () => {
      const attempts: Array<[string, string]> = [
        ['disable RLS', 'ALTER TABLE departments DISABLE ROW LEVEL SECURITY'],
        ['drop a policy', 'DROP POLICY departments_tenant_isolation ON departments'],
        ['become the owner', 'SET ROLE scaleos_owner'],
        ['edit the audit log', 'UPDATE audit_events SET action = action'],
        ['delete the audit log', 'DELETE FROM audit_events'],
        ['truncate a table', 'TRUNCATE departments'],
        ['change the feature catalogue', 'UPDATE features SET name = name'],
        ['read migration history', 'SELECT * FROM _prisma_migrations'],
      ];
      const allowed: string[] = [];
      for (const [label, sql] of attempts) {
        const outcome = await asApp(b.organizationId, (tx) => tx.$executeRawUnsafe(sql), {
          rollback: true,
        }).then(
          () => 'allowed',
          () => 'denied',
        );
        if (outcome === 'allowed') allowed.push(label);
      }
      expect(allowed).toEqual([]);
    });
  });

  describe('API layer', () => {
    const readRoutes: Array<[string, string]> = [
      ['department', '/api/v1/departments/'],
      ['team', '/api/v1/teams/'],
      ['lead', '/api/v1/crm/leads/'],
      ['project', '/api/v1/projects/'],
      ['task', '/api/v1/tasks/'],
      ['invoice', '/api/v1/finance/invoices/'],
    ];

    it("B cannot read A's records by id", async () => {
      for (const [key, path] of readRoutes) {
        const response = await b.agent.get(`${path}${ids.a[key]}`);
        expect([403, 404], `${path}`).toContain(response.status);
        expect(JSON.stringify(response.body)).not.toContain('Alpha');
      }
    });

    it("B cannot change or delete A's records", async () => {
      const attempts: Array<[string, string, Record<string, unknown>?]> = [
        ['patch', `/api/v1/departments/${ids.a.department}`, { name: 'Hijacked' }],
        ['patch', `/api/v1/teams/${ids.a.team}`, { name: 'Hijacked' }],
        ['patch', `/api/v1/crm/leads/${ids.a.lead}`, { name: 'Hijacked' }],
        ['patch', `/api/v1/projects/${ids.a.project}`, { name: 'Hijacked' }],
        ['patch', `/api/v1/tasks/${ids.a.task}`, { title: 'Hijacked' }],
        ['patch', `/api/v1/finance/invoices/${ids.a.invoice}`, { notes: 'Hijacked' }],
        ['post', `/api/v1/crm/leads/${ids.a.lead}/archive`, {}],
        ['post', `/api/v1/projects/${ids.a.project}/archive`, {}],
        ['post', `/api/v1/finance/invoices/${ids.a.invoice}/cancel`, { reason: 'Hijacked' }],
        ['delete', `/api/v1/teams/${ids.a.team}`],
        ['delete', `/api/v1/departments/${ids.a.department}`],
        ['delete', `/api/v1/finance/invoices/${ids.a.invoice}`],
      ];
      for (const [method, path, body] of attempts) {
        const response = await b.agent[method as 'patch' | 'post' | 'delete'](path).send(
          body ?? {},
        );
        expect([400, 403, 404, 409], `${method} ${path}`).toContain(response.status);
      }
      const departments = await ownerQuery<Array<{ name: string; deleted_at: Date | null }>>`
        SELECT name, deleted_at FROM departments WHERE id = ${ids.a.department}::uuid`;
      expect(departments).toEqual([{ name: 'Alpha Design', deleted_at: null }]);
      const projects = await ownerQuery<Array<{ name: string; archived_at: Date | null }>>`
        SELECT name, archived_at FROM projects WHERE id = ${ids.a.project}::uuid`;
      expect(projects).toEqual([{ name: 'Alpha Project', archived_at: null }]);
      const tasks = await ownerQuery<
        Array<{ title: string }>
      >`SELECT title FROM tasks WHERE id = ${ids.a.task}::uuid`;
      expect(tasks).toEqual([{ title: 'Alpha Task' }]);
      const invoices = await ownerQuery<Array<{ status: string; notes: string | null }>>`
        SELECT status::text AS status, notes FROM finance_invoices WHERE id = ${ids.a.invoice}::uuid`;
      expect(invoices[0]?.notes).not.toBe('Hijacked');
      expect(invoices[0]?.status).toBe('draft');
    });

    it("B's lists never include A's records", async () => {
      const lists = [
        '/api/v1/departments',
        '/api/v1/teams',
        '/api/v1/crm/leads',
        '/api/v1/projects',
        '/api/v1/tasks',
        '/api/v1/time-entries',
        '/api/v1/finance/invoices',
        '/api/v1/organizations/current/members',
        '/api/v1/organizations/current/audit-logs',
      ];
      const aIds = Object.values(ids.a);
      for (const path of lists) {
        const response = await b.agent.get(path);
        expect(response.status, path).toBe(200);
        const text = JSON.stringify(response.body);
        for (const id of aIds) expect(text, `${path} leaks ${id}`).not.toContain(id);
        expect(text).not.toContain(a.organizationId);
      }
    });

    it("B cannot act inside A by naming A's workspace in x-organization-id", async () => {
      for (const path of [
        '/api/v1/organizations/current',
        '/api/v1/departments',
        '/api/v1/projects',
        '/api/v1/finance/invoices',
      ]) {
        const response = await b.agent.get(path).set('x-organization-id', a.organizationId);
        expect(response.status, path).toBe(403);
      }
    });

    it("B cannot link its own records to A's", async () => {
      const attempts: Array<[string, string, Record<string, unknown>]> = [
        ['task -> A project', '/api/v1/tasks', { title: 'Cross link', projectId: ids.a.project }],
        [
          'time entry -> A project',
          '/api/v1/time-entries',
          { projectId: ids.a.project, durationMinutes: 30 },
        ],
        [
          'invoice -> A client',
          '/api/v1/finance/invoices',
          {
            clientId: ids.a.client,
            lines: [{ description: 'Cross link', quantity: 1, unitPrice: 1 }],
          },
        ],
        [
          'invoice -> A project',
          '/api/v1/finance/invoices',
          {
            clientId: ids.b.client,
            projectId: ids.a.project,
            lines: [{ description: 'Cross link', quantity: 1, unitPrice: 1 }],
          },
        ],
        [
          'team -> A department',
          '/api/v1/teams',
          { name: 'Cross link', departmentId: ids.a.department },
        ],
        [
          'task -> A client',
          '/api/v1/tasks',
          { title: 'Cross link', projectId: ids.b.project, clientId: ids.a.client },
        ],
        ['project -> A client', '/api/v1/projects', { name: 'Cross link', clientId: ids.a.client }],
      ];
      const accepted: string[] = [];
      for (const [label, path, body] of attempts) {
        const response = await b.agent.post(path).send(body);
        if (response.status < 400) accepted.push(`${label} (${response.status})`);
        else
          expect(
            response.status,
            `${label} should be a clear client error, not a crash`,
          ).toBeLessThan(500);
      }
      expect(accepted).toEqual([]);
    });
  });

  it('an outside collaborator sees only assigned projects and nothing workspace-wide', async () => {
    const owner = (fn: (tx: TenantTransaction) => Promise<unknown>) => withPlatformAccess(t.owner, fn);
    const mine = idOf((await a.agent.post('/api/v1/projects').send({ name: 'Shared project' })).body);
    const other = idOf((await a.agent.post('/api/v1/projects').send({ name: 'Other client project' })).body);
    const roles = await a.agent.get('/api/v1/roles');
    const roleId = roles.body.items.find((r: { key: string }) => r.key === 'client_collaborator').id;
    const invite = await a.agent
      .post('/api/v1/organizations/current/invitations')
      .send({ email: `collab-${randomUUID()}@scaleos.test`, roleId });
    expect(invite.status, JSON.stringify(invite.body)).toBe(201);
    const token = new URL(invite.body.devInvitationUrl).searchParams.get('token');
    const collab = t.agent();
    await collab
      .post(`/api/v1/invitations/${token}/accept`)
      .send({ firstName: 'Out', lastName: 'Side', password: 'Str0ng-Passw0rd!' });
    await syncCsrf(collab);
    const me = await collab.get('/api/v1/auth/me');
    await owner((tx) =>
      tx.projectMember.create({ data: { organizationId: a.organizationId, projectId: mine, userId: me.body.user.id } }),
    );

    expect((await collab.get(`/api/v1/projects/${mine}`)).status).toBe(200);
    expect((await collab.get(`/api/v1/projects/${other}`)).status).toBe(404);
    const list = await collab.get('/api/v1/projects');
    expect(JSON.stringify(list.body)).not.toContain('Other client project');
    for (const path of ['/finance/invoices', '/clients', '/proposals', '/billing/reminders', '/files', '/crm/leads']) {
      expect((await collab.get(`/api/v1${path}`)).status, path).toBe(403);
    }
    expect(me.body.permissions).not.toContain('finance.invoices.read');
  });
});
