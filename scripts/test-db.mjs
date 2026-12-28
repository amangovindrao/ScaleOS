#!/usr/bin/env node
/**
 * Throwaway PostgreSQL cluster for security and isolation tests.
 *
 *   node scripts/test-db.mjs init    create .tmp-pg-sec, roles and database, run migrations
 *   node scripts/test-db.mjs start   start the cluster
 *   node scripts/test-db.mjs stop    stop the cluster
 *   node scripts/test-db.mjs env     print the connection settings the tests use
 *
 * The cluster listens on 127.0.0.1 only and uses trust auth, so it needs no passwords.
 * Never point these settings at a shared or production database.
 *
 * Logins (see docs/SECURITY_ARCHITECTURE.md):
 *   scaleon_owner     owns tables, runs migrations (CREATEROLE)
 *   scaleon_app       API requests; subject to row-level security, cannot bypass it
 *   scaleon_platform  narrow cross-tenant paths (login, invitations, webhooks)
 *   scaleon_console   Owner Console API; account and usage data only
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const DATA = path.join(ROOT, '.tmp-pg-sec', 'data');
const LOG = path.join(ROOT, '.tmp-pg-sec', 'server.log');
const PORT = process.env.TEST_PG_PORT ?? '55432';
const DB = 'scaleon_test';
const BIN =
  process.env.PG_BIN ??
  (process.platform === 'win32'
    ? 'C:\\Program Files\\PostgreSQL\\18\\bin'
    : '/usr/lib/postgresql/18/bin');

const exe = (name) => path.join(BIN, process.platform === 'win32' ? `${name}.exe` : name);
const url = (role) => `postgresql://${role}@127.0.0.1:${PORT}/${DB}`;

export const TEST_DB_ENV = {
  DATABASE_URL: url('scaleon_owner'),
  TEST_DATABASE_URL: url('scaleon_owner'),
  DATABASE_URL_APP: url('scaleon_app'),
  DATABASE_URL_PLATFORM: url('scaleon_platform'),
  DATABASE_URL_CONSOLE: url('scaleon_console'),
};

function run(file, args, options = {}) {
  return execFileSync(file, args, { stdio: 'inherit', ...options });
}

function psql(sql, database = 'postgres') {
  run(exe('psql'), [
    '-h',
    '127.0.0.1',
    '-p',
    PORT,
    '-U',
    'postgres',
    '-d',
    database,
    '-v',
    'ON_ERROR_STOP=1',
    '-q',
    '-c',
    sql,
  ]);
}

function isRunning() {
  const result = spawnSync(exe('pg_ctl'), ['status', '-D', DATA], { encoding: 'utf8' });
  return result.status === 0;
}

function start() {
  if (isRunning()) return;
  run(
    exe('pg_ctl'),
    ['start', '-D', DATA, '-l', LOG, '-w', '-o', `-p ${PORT} -c listen_addresses=127.0.0.1`],
    {
      stdio: 'ignore',
    },
  );
}

function stop() {
  if (isRunning()) run(exe('pg_ctl'), ['stop', '-D', DATA, '-m', 'fast', '-w']);
}

function init() {
  if (!existsSync(DATA)) {
    mkdirSync(path.dirname(DATA), { recursive: true });
    run(exe('initdb'), [
      '-D',
      DATA,
      '-U',
      'postgres',
      '--auth=trust',
      '--encoding=UTF8',
      '--locale=C',
    ]);
    appendFileSync(
      path.join(DATA, 'postgresql.conf'),
      `\nlisten_addresses = '127.0.0.1'\nport = ${PORT}\n`,
    );
    writeFileSync(
      path.join(DATA, 'pg_hba.conf'),
      'host all all 127.0.0.1/32 trust\nhost all all ::1/128 trust\n',
    );
  }
  start();
  psql(`DO $$ BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'scaleon_owner') THEN CREATE ROLE scaleon_owner LOGIN CREATEROLE NOSUPERUSER NOBYPASSRLS; END IF;
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'scaleon_app') THEN CREATE ROLE scaleon_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB; END IF;
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'scaleon_platform') THEN CREATE ROLE scaleon_platform LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB; END IF;
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'scaleon_console') THEN CREATE ROLE scaleon_console LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB; END IF;
  END $$;`);
  const exists = spawnSync(
    exe('psql'),
    [
      '-h',
      '127.0.0.1',
      '-p',
      PORT,
      '-U',
      'postgres',
      '-d',
      'postgres',
      '-tAc',
      `SELECT 1 FROM pg_database WHERE datname = '${DB}'`,
    ],
    { encoding: 'utf8' },
  ).stdout.trim();
  if (exists !== '1') psql(`CREATE DATABASE ${DB} OWNER scaleon_owner`);
  psql(
    'REVOKE ALL ON DATABASE scaleon_test FROM PUBLIC; GRANT CONNECT ON DATABASE scaleon_test TO scaleon_app, scaleon_platform, scaleon_console;',
  );
  psql(
    'GRANT ALL ON SCHEMA public TO scaleon_owner; ALTER SCHEMA public OWNER TO scaleon_owner;',
    DB,
  );
  migrate();
  grantLogins();
}

/** Grants the migration's group roles to the test logins (deployments do the same with their own logins). */
function grantLogins() {
  psql(
    'GRANT scaleon_rw TO scaleon_app; ' +
      'GRANT scaleon_rw, scaleon_rls_bypass TO scaleon_platform; ' +
      'GRANT scaleon_console_ro, scaleon_rls_bypass TO scaleon_console;',
    DB,
  );
}

function migrate() {
  run(
    process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
    ['--filter', '@scaleon/database', 'migrate:deploy'],
    {
      cwd: ROOT,
      env: { ...process.env, DATABASE_URL: TEST_DB_ENV.DATABASE_URL },
      shell: process.platform === 'win32',
    },
  );
  run(process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', ['db:seed'], {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL: TEST_DB_ENV.DATABASE_URL },
    shell: process.platform === 'win32',
  });
}

const command = process.argv[2];
if (command === 'init') init();
else if (command === 'start') start();
else if (command === 'stop') stop();
else if (command === 'migrate') {
  migrate();
  grantLogins();
} else if (command === 'reset') {
  start();
  psql(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`);
  init();
} else if (command === 'env') {
  for (const [key, value] of Object.entries(TEST_DB_ENV)) process.stdout.write(`${key}=${value}\n`);
} else if (command === 'run') {
  // node scripts/test-db.mjs run -- pnpm --filter @scaleon/api test
  const args = process.argv.slice(3).filter((arg, index) => !(index === 0 && arg === '--'));
  start();
  const result = spawnSync(args[0], args.slice(1), {
    cwd: process.cwd(),
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, ...TEST_DB_ENV, SCALEON_SECURITY_DB: '1' },
  });
  process.exitCode = result.status ?? 1;
} else if (command !== undefined) {
  process.stderr.write(`Unknown command "${command}". Use init, start, stop, migrate or env.\n`);
  process.exitCode = 1;
}
