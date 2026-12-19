#!/usr/bin/env node
// Non-database foundation checks: exercises the built workspace packages the same
// way the API and worker will consume them. Run after `pnpm build`.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(resolve(root, 'package.json'));

const types = require(resolve(root, 'packages/types/dist/index.js'));
const shared = require(resolve(root, 'packages/shared/dist/index.js'));
const validation = require(resolve(root, 'packages/validation/dist/index.js'));
const permissions = require(resolve(root, 'packages/permissions/dist/index.js'));

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  process.stdout.write(`ok - ${name}\n`);
}

check('permission catalog has unique keys across both scopes', () => {
  const keys = permissions.PERMISSION_KEYS;
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(keys.includes('crm.leads.read'));
  assert.ok(keys.includes('hr.employees.compensation.read'));
  assert.ok(keys.includes('platform.tenant_audit.read'));
  assert.equal(permissions.PERMISSIONS.filter((p) => p.scope === 'platform').length, 7);
  for (const p of permissions.PERMISSIONS) {
    assert.equal(p.key, p.key.toLowerCase());
    assert.ok(p.description.length > 0);
  }
});

check('role templates only reference catalog keys and expand within their scope', () => {
  const byKey = permissions.PERMISSION_BY_KEY;
  for (const template of permissions.ORGANIZATION_ROLE_TEMPLATES) {
    assert.equal(template.scope, 'organization');
    const expanded = permissions.expandRoleTemplate(template);
    assert.ok(expanded.length > 0, `${template.key} expands to nothing`);
    for (const key of expanded) {
      assert.equal(byKey.get(key)?.scope, 'organization');
    }
  }
  for (const template of permissions.PLATFORM_ROLE_TEMPLATES) {
    const expanded = permissions.expandRoleTemplate(template);
    assert.ok(expanded.length > 0);
    for (const key of expanded) {
      assert.equal(byKey.get(key)?.scope, 'platform', `${template.key} leaked ${key}`);
    }
  }
});

check('owner and admin roles differ only on billing.subscription.manage', () => {
  const owner = permissions.expandRoleTemplate(permissions.findRoleTemplate('org_owner'));
  const admin = permissions.expandRoleTemplate(permissions.findRoleTemplate('agency_admin'));
  const ownerOrg = owner.filter((key) => key !== 'billing.subscription.manage');
  assert.deepEqual(ownerOrg, admin);
  assert.ok(owner.includes('billing.subscription.manage'));
});

check('operations manager cannot see compensation, audit or security', () => {
  const ops = new Set(
    permissions.expandRoleTemplate(permissions.findRoleTemplate('operations_manager')),
  );
  for (const denied of [
    'hr.employees.compensation.read',
    'platform.audit.read',
    'platform.audit.export',
    'platform.security.read',
    'platform.security.manage',
    'billing.subscription.read',
    'billing.subscription.manage',
  ]) {
    assert.ok(!ops.has(denied), `operations_manager unexpectedly has ${denied}`);
  }
  assert.ok(ops.has('delivery.projects.create'));
  assert.ok(ops.has('crm.deals.manage'));
});

check('client collaborator is confined to the portal surface', () => {
  const client = new Set(
    permissions.expandRoleTemplate(permissions.findRoleTemplate('client_collaborator')),
  );
  assert.ok(client.has('portal.access'));
  assert.ok(client.has('delivery.approvals.approve'));
  assert.ok(!client.has('crm.deals.read'));
  assert.ok(!client.has('delivery.tasks.create'));
  assert.ok(!client.has('platform.members.read'));
});

check('evaluation honours expiry, suspension, scope and catalog membership', () => {
  const now = new Date('2026-01-01T00:00:00Z');
  const effective = permissions.resolveEffectivePermissions(
    [
      {
        roleScope: 'organization',
        permissions: ['crm.leads.read', 'platform.tenants.read', 'not.a.real.key'],
      },
      {
        roleScope: 'organization',
        permissions: ['crm.leads.delete'],
        expiresAt: new Date('2025-12-31T23:59:59Z'),
      },
      {
        roleScope: 'organization',
        permissions: ['crm.deals.read'],
        suspended: true,
      },
      { roleScope: 'platform', permissions: ['platform.tenants.read'] },
    ],
    'organization',
    now,
  );
  assert.deepEqual([...effective].sort(), ['crm.leads.read']);

  const principal = { userId: 'u1', permissions: effective };
  assert.equal(permissions.can(principal, 'crm.leads.read'), true);
  assert.equal(permissions.can(principal, 'crm.leads.delete'), false);
  assert.equal(permissions.can({ ...principal, suspended: true }, 'crm.leads.read'), false);
  assert.equal(permissions.canAny(principal, ['crm.deals.read', 'crm.leads.read']), true);
  assert.equal(permissions.canAll(principal, ['crm.leads.read', 'crm.deals.read']), false);
});

check('event catalog is unique and covers registered queue names', () => {
  const events = types.EVENT_TYPES;
  assert.equal(new Set(events).size, events.length);
  assert.ok(events.length >= 100);
  assert.ok(events.includes('finance.invoice.created'));
  for (const queue of types.QUEUE_NAMES) {
    assert.equal(typeof queue, 'string');
  }
  assert.equal(new Set(types.QUEUE_NAMES).size, types.QUEUE_NAMES.length);
});

check('error envelope serializes AppError subclasses', () => {
  const err = new shared.ValidationError('Bad input', [{ path: 'email', message: 'Invalid' }]);
  const envelope = shared.toErrorEnvelope(err, 'req-1');
  assert.deepEqual(envelope, {
    error: {
      code: 'VALIDATION_FAILED',
      message: 'Bad input',
      details: [{ path: 'email', message: 'Invalid' }],
      requestId: 'req-1',
    },
  });
  const unknown = shared.toErrorEnvelope(new Error('boom'), 'req-2');
  assert.equal(unknown.error.code, 'INTERNAL_ERROR');
  assert.equal(unknown.error.message, 'An unexpected error occurred');
  assert.equal(unknown.error.requestId, 'req-2');
});

check('retry classification marks permanent errors non-retryable', () => {
  assert.equal(shared.isRetryableError(new shared.ValidationError('x')), false);
  assert.equal(shared.isRetryableError(new shared.NotFoundError('x')), false);
  assert.equal(shared.isRetryableError(new shared.ServiceUnavailableError()), true);
  assert.equal(shared.isRetryableError(new Error('network blip')), true);
});

check('cursor round-trips and rejects malformed input', () => {
  const id = '0190f5e0-7c2a-7c3e-9d4b-2f1a6c8e0b11';
  const createdAt = '2026-12-20T10:15:30.000Z';
  const cursor = shared.encodeCursor({ createdAt, id });
  assert.deepEqual(shared.decodeCursor(cursor), { createdAt, id });
  assert.equal(shared.decodeCursor('not-base64!'), null);
  assert.equal(shared.decodeCursor(shared.encodeCursor({ createdAt, id: 'nope' })), null);
});

check('API env parsing applies defaults and tolerates unrelated process.env keys', () => {
  const env = validation.parseApiEnv({
    DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
    PATH: '/usr/bin',
    UNRELATED: '1',
  });
  assert.equal(env.API_PORT, 3001);
  assert.equal(env.NODE_ENV, 'development');
  assert.equal(env.DEFAULT_CURRENCY, 'INR');
  assert.equal(env.RATE_LIMIT_LIMIT, 300);
  assert.equal(env.TRUST_PROXY, false);
  assert.equal(env.REDIS_URL, undefined);
  assert.throws(
    () => validation.parseApiEnv({ DATABASE_URL: 'mysql://nope' }),
    (error) => error instanceof validation.EnvValidationError && error.issues.length > 0,
  );
});

check('worker env requires REDIS_URL and web env defaults', () => {
  const worker = validation.parseWorkerEnv({
    DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
    REDIS_URL: 'redis://localhost:6379',
  });
  assert.equal(worker.WORKER_CONCURRENCY, 5);
  assert.throws(
    () => validation.parseWorkerEnv({ DATABASE_URL: 'postgresql://u:p@localhost:5432/db' }),
    validation.EnvValidationError,
  );
  const web = validation.parseWebEnv({});
  assert.equal(web.PORT, 3000);
  assert.equal(web.NEXT_PUBLIC_API_BASE_URL, '/api/v1');
});

process.stdout.write(`\n${passed} foundation checks passed\n`);
