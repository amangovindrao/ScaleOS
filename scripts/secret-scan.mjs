#!/usr/bin/env node
/**
 * Secret scan with gitleaks over the full git history and the current source tree.
 * gitleaks (MIT) is not an npm dependency: install it from https://github.com/gitleaks/gitleaks/releases
 * (verify the checksum), put it on PATH, or set GITLEAKS_BIN. Exits non-zero on any finding.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const candidates = [
  process.env.GITLEAKS_BIN,
  process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'scaleon-tools', 'gitleaks', 'gitleaks.exe') : undefined,
  'gitleaks',
].filter(Boolean);

const bin = candidates.find((candidate) => candidate === 'gitleaks' || existsSync(candidate));
const common = ['--config', '.gitleaks.toml', '--redact', '--no-banner', '--exit-code', '1'];
const runs = [
  ['git', '.', ...common],
  ['dir', 'apps', 'packages', 'database', 'scripts', 'docs', 'infrastructure', ...common],
];

let failed = false;
for (const args of runs) {
  const result = spawnSync(bin, args, { stdio: 'inherit' });
  if (result.error) {
    process.stderr.write(`gitleaks not found (${result.error.message}). Install it or set GITLEAKS_BIN.\n`);
    process.exit(2);
  }
  if (result.status !== 0) failed = true;
}
process.exit(failed ? 1 : 0);
