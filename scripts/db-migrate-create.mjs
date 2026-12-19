#!/usr/bin/env node
// Creates a new empty migration folder with SQL diffed from the existing migrations
// to the current Prisma schema. Usage: node scripts/db-migrate-create.mjs <name>
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const databaseDir = resolve(root, 'database');
const migrationsDir = resolve(databaseDir, 'migrations');
const schemaDir = resolve(databaseDir, 'schema');

const rawName = (process.argv[2] ?? '').trim().toLowerCase();
if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(rawName)) {
  process.stderr.write('Usage: node scripts/db-migrate-create.mjs <kebab-case-name>\n');
  process.exit(1);
}

const existing = existsSync(migrationsDir)
  ? readdirSync(migrationsDir).filter(
      (entry) => !entry.startsWith('.') && entry !== 'migration_lock.toml',
    )
  : [];

const now = new Date();
const pad = (value) => String(value).padStart(2, '0');
const timestamp = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`;
const targetDir = resolve(migrationsDir, `${timestamp}_${rawName}`);

const args = ['prisma', 'migrate', 'diff', '--script', '--to-schema', schemaDir];
if (existing.length === 0) {
  args.push('--from-empty');
} else {
  args.push('--from-migrations', migrationsDir);
  if (process.env.SHADOW_DATABASE_URL) {
    args.push('--shadow-database-url', process.env.SHADOW_DATABASE_URL);
  }
}

const result = spawnSync('npx', args, {
  cwd: databaseDir,
  encoding: 'utf8',
  shell: process.platform === 'win32',
});

if (result.status !== 0) {
  process.stderr.write(result.stderr ?? '');
  process.stderr.write(
    '\nMigration diff failed. Set SHADOW_DATABASE_URL if Prisma asks for a shadow database.\n',
  );
  process.exit(result.status ?? 1);
}

mkdirSync(targetDir, { recursive: true });
writeFileSync(resolve(targetDir, 'migration.sql'), result.stdout, 'utf8');
process.stdout.write(`Created ${targetDir}\n`);
