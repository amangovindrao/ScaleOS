#!/usr/bin/env node
// Development-only database reset: drops and rebuilds the schema, then re-seeds.
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.env.NODE_ENV === 'production') {
  process.stderr.write('Refusing to reset the database with NODE_ENV=production.\n');
  process.exit(1);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const databaseDir = resolve(root, 'database');
const shell = process.platform === 'win32';

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit', shell });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

run('npx', ['prisma', 'migrate', 'reset', '--force', '--skip-seed'], databaseDir);
run('pnpm', ['db:seed'], root);
