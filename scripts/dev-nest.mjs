#!/usr/bin/env node
/**
 * Development server for a NestJS app. tsx and esbuild drop the decorator metadata that Nest
 * needs for injection, so this compiles with tsc in watch mode and restarts node on each rebuild.
 * Usage (from the app folder): node ../../scripts/dev-nest.mjs <entry.js>
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, watch } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const entry = path.resolve(process.argv[2] ?? 'dist/main.js');
const outDir = path.resolve('dist');
const tscBin = path.join(
  path.dirname(createRequire(import.meta.url).resolve('typescript/package.json')),
  'bin/tsc',
);

const tsc = spawn(
  process.execPath,
  [tscBin, '-p', 'tsconfig.build.json', '--watch', '--preserveWatchOutput'],
  {
    stdio: 'inherit',
  },
);

let app = null;
let timer = null;
let stopping = false;

function start() {
  if (stopping || !existsSync(entry)) return;
  app = spawn(process.execPath, [entry], { stdio: 'inherit' });
  app.on('exit', () => {
    app = null;
  });
}

function restart() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (app) (app.once('exit', start), app.kill());
    else start();
  }, 300);
}

const watcher = watch(outDir, { recursive: true }, (_event, file) => {
  if (file && String(file).endsWith('.js')) restart();
});

function stop() {
  stopping = true;
  watcher.close();
  tsc.kill();
  app?.kill();
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
tsc.on('exit', (code) => {
  if (!stopping) process.exit(code ?? 1);
});

// tsc --watch does not report its first build, so wait for the entry file to appear.
const first = spawnSync(process.execPath, [tscBin, '-p', 'tsconfig.build.json'], {
  stdio: 'inherit',
});
if (first.status !== 0) process.exit(first.status ?? 1);
start();
